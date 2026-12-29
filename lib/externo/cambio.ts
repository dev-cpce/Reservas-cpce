// Cambio de horario de una reserva pendiente de pago desde WhatsApp.
//
// La base decide (cambiar_reserva_pendiente): acá solo se detecta que el pedido se
// pisa con una reserva del mismo cliente y se arma el texto que recibe.
// Sin imports con alias (@/): se puede probar con `node --test` (tests/).
import type { SupabaseClient } from '@supabase/supabase-js';
import type { RespuestaHandler } from './turnos.ts';

export interface PedidoReserva {
  chat_id?: unknown;
  id_recurso?: unknown;
  fecha_reserva?: unknown;
  hora_inicio?: unknown;
  duracion_minutos?: unknown;
  categoria?: unknown;
  turno?: unknown;
  adicionales?: unknown;
  codigo_voucher?: unknown;
}

interface ReservaPropia {
  id_reserva: number;
  id_recurso: number;
  id_turno: number | null;
  hora_inicio: string;
  hora_fin: string;
  duracion_minutos: number;
  estado_reserva: string;
  fecha_expiracion_pago: string | null;
}

interface Recurso {
  id_recurso: number;
  nombre: string;
  id_categoria: number | null;
}

const hhmm = (h: unknown) => String(h ?? '').slice(0, 5);
const fechaCorta = (f: string) => f.split('-').reverse().slice(0, 2).join('/');
const plata = (v: unknown) => '$' + String(Math.round(Number(v))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

function aMinutos(h: string): number {
  const [horas, minutos] = h.split(':').map(Number);
  return horas * 60 + minutos;
}

// Un fin igual o anterior al inicio cae en el día siguiente.
function sePisan(inicioA: string, finA: string, inicioB: string, finB: string): boolean {
  const rango = (i: string, f: string) => {
    const desde = aMinutos(i);
    const hasta = aMinutos(f);
    return [desde, hasta <= desde ? hasta + 1440 : hasta];
  };
  const [a1, a2] = rango(inicioA, finA);
  const [b1, b2] = rango(inicioB, finB);
  return a1 < b2 && b1 < a2;
}

// Cliente que convierte "crear reserva" en "reemplazar la pendiente por esta", para
// reutilizar sin cambios las validaciones y respuestas del alta.
export function clienteParaCambio(supabase: SupabaseClient, idReserva: number): SupabaseClient {
  return {
    from: (tabla: string) => supabase.from(tabla),
    rpc: (nombre: string, args: Record<string, unknown>) =>
      nombre === 'crear_reserva_turno' || nombre === 'crear_reserva_recurso'
        ? supabase.rpc('cambiar_reserva_pendiente', {
            p_id_reserva: idReserva,
            p_id_cliente: args.p_id_cliente,
            p_datos: args,
            p_simular: false,
          })
        : supabase.rpc(nombre, args),
  } as unknown as SupabaseClient;
}

function rechazo(errorCode: string, mensaje: string): RespuestaHandler {
  return {
    status: 409,
    body: { success: false, error: mensaje, data: { error_code: errorCode, mensaje_cliente: mensaje } },
  };
}

// Devuelve null cuando el pedido debe seguir el alta normal (no se pisa con nada
// propio, o los datos no alcanzan: el alta se encarga de validarlos).
export async function evaluarCambio(
  supabase: SupabaseClient,
  pedido: PedidoReserva,
  horaFin: string | null,
  ahora: Date = new Date()
): Promise<RespuestaHandler | null> {
  const { chat_id: chatId, fecha_reserva: fecha } = pedido;
  if (typeof chatId !== 'string' || typeof fecha !== 'string') return null;
  // Con cupón no hay cambio: sigue el alta, que valida el código.
  if (typeof pedido.codigo_voucher === 'string' && pedido.codigo_voucher.trim() !== '') return null;

  const categoria =
    typeof pedido.categoria === 'string' && pedido.categoria.trim() !== '' && pedido.categoria !== 'PADEL'
      ? pedido.categoria.trim().toUpperCase()
      : null;

  const { data: cliente } = await supabase
    .from('cliente')
    .select('id_cliente')
    .eq('chat_id', chatId)
    .maybeSingle();
  if (!cliente) return null;

  const { data: filas } = await supabase
    .from('reserva')
    .select('id_reserva, id_recurso, id_turno, hora_inicio, hora_fin, duracion_minutos, estado_reserva, fecha_expiracion_pago')
    .eq('id_cliente', cliente.id_cliente)
    .eq('fecha_reserva', fecha)
    .in('estado_reserva', ['pendiente', 'confirmada']);

  const vigentes = ((filas ?? []) as ReservaPropia[]).filter(
    (r) =>
      r.estado_reserva === 'confirmada' ||
      !r.fecha_expiracion_pago ||
      new Date(r.fecha_expiracion_pago) > ahora
  );
  if (vigentes.length === 0) return null;

  const { data: recursosData } = await supabase.from('recurso').select('id_recurso, nombre, id_categoria');
  const recursos = new Map(((recursosData ?? []) as Recurso[]).map((r) => [r.id_recurso, r]));

  let parametros: Record<string, unknown>;
  let propias: ReservaPropia[];
  let esMisma: (r: ReservaPropia) => boolean;
  let nuevoHorario: (nombreRecurso: string) => string;
  let unidadAutomatica = false;

  if (categoria) {
    const { data: cat } = await supabase
      .from('recurso_categoria')
      .select('id_categoria, nombre, asignacion_automatica')
      .eq('codigo', categoria)
      .maybeSingle();
    const { data: turno } = await supabase
      .from('turno_catalogo')
      .select('id_turno, nombre, hora_inicio, hora_fin')
      .eq('codigo', String(pedido.turno ?? '').trim().toUpperCase())
      .maybeSingle();
    if (!cat || !turno) return null;

    unidadAutomatica = cat.asignacion_automatica === true;
    // Un salón o quincho ocupa el día completo: cuenta cualquier turno de esa fecha.
    propias = vigentes.filter((r) => recursos.get(r.id_recurso)?.id_categoria === cat.id_categoria);
    esMisma = (r) => r.id_turno === turno.id_turno;
    nuevoHorario = () =>
      `${cat.nombre} — ${fechaCorta(fecha)}, ${turno.nombre} (${hhmm(turno.hora_inicio)} a ${hhmm(turno.hora_fin)})`;
    parametros = {
      p_categoria: categoria,
      p_fecha: fecha,
      p_id_turno: turno.id_turno,
      p_adicionales: Array.isArray(pedido.adicionales) ? pedido.adicionales : [],
    };
  } else {
    const idRecurso = Number(pedido.id_recurso);
    const inicio = pedido.hora_inicio;
    const duracion = Number(pedido.duracion_minutos);
    if (!idRecurso || typeof inicio !== 'string' || !horaFin) return null;

    propias = vigentes.filter(
      (r) => r.id_recurso === idRecurso && sePisan(inicio, horaFin, r.hora_inicio, r.hora_fin)
    );
    esMisma = (r) => hhmm(r.hora_inicio) === hhmm(inicio) && r.duracion_minutos === duracion;
    nuevoHorario = (nombre) => `${nombre} — ${fechaCorta(fecha)}, ${hhmm(inicio)} a ${hhmm(horaFin)}`;
    parametros = {
      p_id_recurso: idRecurso,
      p_fecha_reserva: fecha,
      p_hora_inicio: inicio,
      p_hora_fin: horaFin,
      p_duracion_minutos: duracion,
    };
  }

  const pendiente = propias.find((r) => r.estado_reserva === 'pendiente');
  const actual = pendiente ?? propias[0];
  if (!actual) return null;

  const nombreRecurso = recursos.get(actual.id_recurso)?.nombre ?? 'Reserva';
  const descripcion = `${nombreRecurso} — ${fechaCorta(fecha)}, ${hhmm(actual.hora_inicio)} a ${hhmm(actual.hora_fin)} (N° ${actual.id_reserva})`;

  if (!pendiente) {
    // Con varias unidades (quinchos) puede querer otra además de la ya pagada.
    if (unidadAutomatica) return null;
    return rechazo(
      'RESERVA_YA_CONFIRMADA',
      `Ya tenés una reserva *confirmada*:\n📌 ${descripcion}\n\nLas reservas pagadas no se pueden cambiar desde acá; para modificar el horario comunicate con administración.\n\nSi querés otro turno aparte, decime el día y la hora.`
    );
  }

  if (esMisma(pendiente)) {
    return rechazo(
      'MISMA_RESERVA',
      `Ya tenés esa reserva *pendiente de pago*:\n📌 ${descripcion}\n\nPagala con el enlace que te envié más arriba antes de que venza.`
    );
  }

  const { data: simulacion, error } = await supabase.rpc('cambiar_reserva_pendiente', {
    p_id_reserva: pendiente.id_reserva,
    p_id_cliente: cliente.id_cliente,
    p_datos: parametros,
    p_simular: true,
  });
  if (error || !simulacion) return null;

  const resultado = simulacion as { success?: boolean; error_code?: string; costo_reserva?: number };
  const nuevo = nuevoHorario(recursos.get(Number(pedido.id_recurso))?.nombre ?? nombreRecurso);
  const seMantiene = `Tu reserva pendiente sigue igual:\n📌 ${descripcion}\nPodés pagarla con el enlace que te envié.`;

  if (!resultado.success) {
    return resultado.error_code === 'CAMBIO_LIMITE'
      ? rechazo('CAMBIO_LIMITE', `Esa reserva ya se cambió una vez y no se puede volver a cambiar.\n\n${seMantiene}`)
      : rechazo('CAMBIO_NO_DISPONIBLE', `No puedo cambiarla: *${nuevo}* no está disponible 😔\n\n${seMantiene}`);
  }

  // La propuesta vale solo para la próxima respuesta (el contexto la borra).
  const { error: errorGuardar } = await supabase.from('user_context').upsert(
    {
      chat_id: chatId,
      cambio_propuesto: {
        id_reserva: pendiente.id_reserva,
        vence: pendiente.fecha_expiracion_pago,
        pedido: {
          categoria,
          fecha,
          turno: categoria ? pedido.turno : null,
          adicionales: categoria ? parametros.p_adicionales : null,
          id_recurso: categoria ? null : Number(pedido.id_recurso),
          hora_inicio: categoria ? null : pedido.hora_inicio,
          duracion_minutos: categoria ? null : Number(pedido.duracion_minutos),
        },
      },
    },
    { onConflict: 'chat_id' }
  );
  if (errorGuardar) return null;

  const importe = resultado.costo_reserva != null ? `\n💰 A pagar: ${plata(resultado.costo_reserva)}` : '';

  return rechazo(
    'CAMBIO_PENDIENTE',
    `Tenés una reserva *pendiente de pago*:\n📌 ${descripcion}\n\n¿La cambio por esta?\n🔄 *${nuevo}*${importe}\n\nRespondé *Sí* para cambiarla o *No* para mantenerla.\n\n⚠️ Si la cambiás, *no pagues el enlace anterior*: va a quedar vencido y te envío uno nuevo.`
  );
}
