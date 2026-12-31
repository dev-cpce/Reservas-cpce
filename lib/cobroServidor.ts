// Parte de servidor del cobro, compartida por las acciones del panel y las rutas de n8n.
// Recibe el cliente de Supabase para que cada una use el suyo (usuario o service role).
import type { SupabaseClient } from '@supabase/supabase-js';
import { armarPreferencia, correspondeCobrarTotal, type DatosCobro } from '@/lib/cobro';

export interface ReservaCobrable {
  id_reserva: number;
  id_cliente: number;
  id_recurso: number;
  id_turno: number | null;
  fecha_reserva: string;
  hora_inicio: string;
  hora_fin: string;
  costo_reserva: number | string | null;
  precio_total: number | string | null;
}

interface ImportesTurno {
  id_reserva?: number;
  hora_inicio?: unknown;
  costo_reserva?: unknown;
  precio_total?: unknown;
  saldo?: unknown;
  es_sena?: boolean;
}

// La función de la base siempre seña los salones. Con menos de 72 h se cobra el total.
export async function aplicarCobroTotal<T extends ImportesTurno>(
  supabase: SupabaseClient,
  resultado: T,
  fecha: string
): Promise<T> {
  if (!resultado.es_sena || !correspondeCobrarTotal(fecha, String(resultado.hora_inicio))) return resultado;

  const total = Number(resultado.precio_total);
  const { error } = await supabase
    .from('reserva')
    .update({ costo_reserva: total })
    .eq('id_reserva', resultado.id_reserva)
    .eq('estado_reserva', 'pendiente');
  // Si no se pudo, queda como una seña común: el recordatorio del saldo la alcanza igual.
  if (error) return resultado;
  return { ...resultado, costo_reserva: total, saldo: 0, es_sena: false };
}

export async function totalAprobado(supabase: SupabaseClient, idReserva: number): Promise<number> {
  const { data, error } = await supabase
    .from('pago')
    .select('monto')
    .eq('id_reserva', idReserva)
    .eq('estado_pago', 'aprobado');
  if (error) throw new Error(`No se pudo consultar los pagos: ${error.message}`);
  return (data ?? []).reduce((suma, p) => suma + Number(p.monto), 0);
}

export async function cargarDatosCobro(
  supabase: SupabaseClient,
  reserva: ReservaCobrable
): Promise<DatosCobro> {
  const conTurno = reserva.id_turno != null;
  const [cliente, recurso, turno, adicionales] = await Promise.all([
    supabase.from('cliente').select('nombre, apellido, chat_id').eq('id_cliente', reserva.id_cliente).single(),
    supabase.from('recurso').select('nombre').eq('id_recurso', reserva.id_recurso).single(),
    conTurno
      ? supabase.from('turno_catalogo').select('nombre').eq('id_turno', reserva.id_turno).single()
      : Promise.resolve({ data: null }),
    conTurno
      ? supabase.from('reserva_adicional').select('cantidad, adicional(nombre)').eq('id_reserva', reserva.id_reserva)
      : Promise.resolve({ data: [] }),
  ]);
  if (!cliente.data || !recurso.data) throw new Error('No se pudieron cargar los datos de la reserva.');

  const monto = Number(reserva.costo_reserva);
  return {
    id_reserva: reserva.id_reserva,
    fecha_reserva: reserva.fecha_reserva,
    hora_inicio: reserva.hora_inicio,
    hora_fin: reserva.hora_fin,
    recurso: recurso.data.nombre,
    turno: conTurno ? turno.data?.nombre ?? 'Turno' : null,
    adicionales: (adicionales.data ?? []).map((fila: { cantidad: number; adicional: unknown }) => {
      const adicional = (Array.isArray(fila.adicional) ? fila.adicional[0] : fila.adicional) as
        { nombre: string } | null;
      return { nombre: adicional?.nombre ?? 'Adicional', cantidad: fila.cantidad };
    }),
    monto,
    precio_total: Number(reserva.precio_total ?? monto),
    cliente: cliente.data,
  };
}

export async function crearPreferencia(
  datos: DatosCobro,
  desde: Date,
  hasta: Date
): Promise<{ id?: string; link: string }> {
  const token = process.env.MP_ACCESS_TOKEN;
  const notificationUrl = process.env.MP_NOTIFICATION_URL;
  if (!token || !notificationUrl) {
    throw new Error('Falta configurar Mercado Pago (MP_ACCESS_TOKEN y MP_NOTIFICATION_URL).');
  }

  const respuesta = await fetch('https://api.mercadopago.com/checkout/preferences', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(armarPreferencia(datos, notificationUrl, desde, hasta)),
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  const preferencia = (await respuesta.json().catch(() => null)) as
    { id?: string; init_point?: string; message?: string } | null;
  if (!respuesta.ok || !preferencia?.init_point) {
    throw new Error(`Mercado Pago no generó el link (${preferencia?.message ?? `HTTP ${respuesta.status}`}).`);
  }
  return { id: preferencia.id, link: preferencia.init_point };
}
