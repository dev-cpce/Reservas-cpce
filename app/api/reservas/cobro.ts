'use server';

// Cobro de las reservas creadas desde el panel. Las acciones devuelven {ok:false, message}
// en lugar de lanzar errores porque en producción Next.js oculta el mensaje.

import { createServerComponentClient } from '@supabase/auth-helpers-nextjs';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { tienePermisoUsuario } from '@/lib/auth/tienePermisoUsuario';
import { logSystemEvent } from '@/lib/logger';
import { armarMensajeCobro, armarPreferencia, MARGEN_VENCIMIENTO_MS, type DatosCobro } from '@/lib/cobro';

export type ResultadoCobro =
  | { ok: true; sinPago: true }
  | { ok: true; sinPago: false; link: string; mensaje: string }
  | { ok: false; message: string };

type Supabase = ReturnType<typeof createServerComponentClient>;

async function cargarReserva(supabase: Supabase, idReserva: number) {
  const { data: reserva, error } = await supabase
    .from('reserva')
    .select('*')
    .eq('id_reserva', idReserva)
    .single();
  if (error || !reserva) throw new Error('No se encontró la reserva.');
  return reserva;
}

async function cargarDatosCobro(
  supabase: Supabase,
  reserva: Awaited<ReturnType<typeof cargarReserva>>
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

async function capturar(
  idReserva: number,
  evento: string,
  accion: (requestId: string) => Promise<ResultadoCobro>
): Promise<ResultadoCobro> {
  const requestId = `COB-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  try {
    return await accion(requestId);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error desconocido.';
    await logSystemEvent({
      level: 'error',
      source: 'reservas',
      event: evento,
      message,
      requestId,
      metadata: { id_reserva: idReserva },
    });
    return { ok: false, message };
  }
}

export async function generarLinkPago(idReserva: number): Promise<ResultadoCobro> {
  return capturar(idReserva, 'PAYMENT_LINK_ERROR', async (requestId) => {
    if (!(await tienePermisoUsuario('reservas.crear'))) {
      throw new Error('No tenés permisos para generar links de pago.');
    }
    const supabase = createServerComponentClient({ cookies });
    const reserva = await cargarReserva(supabase, idReserva);

    if (reserva.estado_reserva === 'confirmada' && Number(reserva.costo_reserva) === 0) {
      return { ok: true, sinPago: true };
    }
    if (reserva.estado_reserva !== 'pendiente') {
      throw new Error('Solo se puede generar el link de una reserva pendiente.');
    }

    const desde = new Date();
    const hasta = new Date(new Date(reserva.fecha_expiracion_pago ?? 0).getTime() - MARGEN_VENCIMIENTO_MS);
    const restanteMs = hasta.getTime() - desde.getTime();
    if (!(restanteMs >= 60_000)) {
      throw new Error('El plazo de pago de esta reserva ya venció o está por vencer.');
    }

    const token = process.env.MP_ACCESS_TOKEN;
    const notificationUrl = process.env.MP_NOTIFICATION_URL;
    if (!token || !notificationUrl) {
      throw new Error('Falta configurar Mercado Pago (MP_ACCESS_TOKEN y MP_NOTIFICATION_URL).');
    }

    const datos = await cargarDatosCobro(supabase, reserva);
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

    await logSystemEvent({
      level: 'info',
      source: 'reservas',
      event: 'PAYMENT_LINK_CREATED',
      message: 'Link de pago generado desde el panel',
      requestId,
      metadata: { id_reserva: idReserva, preference_id: preferencia.id, monto: datos.monto },
    });

    return {
      ok: true,
      sinPago: false,
      link: preferencia.init_point,
      mensaje: armarMensajeCobro(datos, preferencia.init_point, Math.ceil(restanteMs / 60_000)),
    };
  });
}

// Cobro en el mostrador: registra el pago (seña o total) como aprobado y confirma la reserva.
export async function registrarPagoEfectivo(idReserva: number): Promise<ResultadoCobro> {
  return capturar(idReserva, 'CASH_PAYMENT_ERROR', async (requestId) => {
    const [puedeCrear, puedeConfirmar] = await Promise.all([
      tienePermisoUsuario('reservas.crear'),
      tienePermisoUsuario('pagos.confirmar'),
    ]);
    if (!puedeCrear || !puedeConfirmar) throw new Error('No tenés permisos para registrar pagos en efectivo.');

    const supabase = createServerComponentClient({ cookies });
    const reserva = await cargarReserva(supabase, idReserva);
    const monto = Number(reserva.costo_reserva);

    if (reserva.estado_reserva === 'confirmada' && monto === 0) return { ok: true, sinPago: true };
    if (reserva.estado_reserva !== 'pendiente') throw new Error('La reserva ya no está pendiente.');

    // Primero el pago: con un pago aprobado la autocancelación ya no toca la reserva.
    const { data: previos, error: previosError } = await supabase
      .from('pago')
      .select('id_pago')
      .eq('id_reserva', idReserva);
    if (previosError) throw new Error(`No se pudo consultar el pago: ${previosError.message}`);

    const pago = { monto, estado_pago: 'aprobado' };
    const { error: pagoError } = previos?.length
      ? await supabase.from('pago').update(pago).eq('id_pago', previos[0].id_pago)
      : await supabase.from('pago').insert({ ...pago, id_reserva: idReserva });
    if (pagoError) throw new Error(`No se pudo registrar el pago: ${pagoError.message}`);

    const { data: confirmada, error } = await supabase
      .from('reserva')
      .update({ estado_reserva: 'confirmada', fecha_expiracion_pago: null })
      .eq('id_reserva', idReserva)
      .eq('estado_reserva', 'pendiente')
      .select('id_reserva');
    if (error || !confirmada?.length) {
      throw new Error('El pago quedó registrado pero no se pudo confirmar la reserva. Revisala en la lista.');
    }

    await logSystemEvent({
      level: 'info',
      source: 'reservas',
      event: 'CASH_PAYMENT_REGISTERED',
      message: 'Pago en efectivo registrado y reserva confirmada',
      requestId,
      metadata: { id_reserva: idReserva, monto },
    });
    revalidatePath('/reservas');
    return { ok: true, sinPago: true };
  });
}
