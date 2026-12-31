'use server';

// Cobro de las reservas creadas desde el panel. Las acciones devuelven {ok:false, message}
// en lugar de lanzar errores porque en producción Next.js oculta el mensaje.

import { createServerComponentClient } from '@supabase/auth-helpers-nextjs';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { tienePermisoUsuario } from '@/lib/auth/tienePermisoUsuario';
import { logSystemEvent } from '@/lib/logger';
import {
  armarMensajeCobro,
  armarMensajeSaldo,
  estaSenada,
  HORAS_LINK_SALDO,
  MARGEN_VENCIMIENTO_MS,
  saldoPendiente,
  type DatosCobro,
} from '@/lib/cobro';
import { cargarDatosCobro, crearPreferencia, totalAprobado } from '@/lib/cobroServidor';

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
    // Una confirmada solo admite link si es un salón señado: se cobra el saldo.
    let saldo = 0;
    if (reserva.estado_reserva === 'confirmada') {
      const pagado = await totalAprobado(supabase, idReserva);
      if (estaSenada(reserva, pagado)) saldo = saldoPendiente(reserva, pagado);
    }
    if (reserva.estado_reserva !== 'pendiente' && saldo === 0) {
      throw new Error('Solo se puede generar el link de una reserva pendiente o señada.');
    }

    const desde = new Date();
    const hasta = saldo
      ? new Date(desde.getTime() + HORAS_LINK_SALDO * 60 * 60 * 1000)
      : new Date(new Date(reserva.fecha_expiracion_pago ?? 0).getTime() - MARGEN_VENCIMIENTO_MS);
    const restanteMs = hasta.getTime() - desde.getTime();
    if (!(restanteMs >= 60_000)) {
      throw new Error('El plazo de pago de esta reserva ya venció o está por vencer.');
    }

    const base = await cargarDatosCobro(supabase, reserva);
    const datos: DatosCobro = saldo ? { ...base, monto: saldo, esSaldo: true } : base;
    const preferencia = await crearPreferencia(datos, desde, hasta);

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
      link: preferencia.link,
      mensaje: saldo
        ? armarMensajeSaldo(datos, preferencia.link)
        : armarMensajeCobro(datos, preferencia.link, Math.ceil(restanteMs / 60_000)),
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
    // El concepto (seña o total) lo completa la base según la reserva.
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

// Cobro en el mostrador del saldo de un salón señado. La reserva ya está confirmada.
export async function registrarSaldoEfectivo(idReserva: number): Promise<ResultadoCobro> {
  return capturar(idReserva, 'CASH_BALANCE_ERROR', async (requestId) => {
    if (!(await tienePermisoUsuario('pagos.confirmar'))) {
      throw new Error('No tenés permisos para registrar pagos en efectivo.');
    }

    const supabase = createServerComponentClient({ cookies });
    const reserva = await cargarReserva(supabase, idReserva);

    const pagado = await totalAprobado(supabase, idReserva);

    if (!estaSenada(reserva, pagado)) throw new Error('La reserva no tiene saldo pendiente.');
    const monto = saldoPendiente(reserva, pagado);

    // Si otra persona lo cobró al mismo tiempo, el índice único rechaza este segundo.
    const { error } = await supabase
      .from('pago')
      .insert({ id_reserva: idReserva, monto, estado_pago: 'aprobado', concepto: 'saldo' });
    if (error) throw new Error(`No se pudo registrar el saldo: ${error.message}`);

    await logSystemEvent({
      level: 'info',
      source: 'reservas',
      event: 'CASH_BALANCE_REGISTERED',
      message: 'Saldo cobrado en efectivo',
      requestId,
      metadata: { id_reserva: idReserva, monto },
    });
    revalidatePath('/reservas');
    return { ok: true, sinPago: true };
  });
}
