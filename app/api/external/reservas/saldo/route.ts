import { NextRequest, NextResponse } from 'next/server';
import { validarApiKeyN8n } from '@/lib/auth/apiKeyN8n';
import { crearClienteWsp } from '@/lib/supabaseWsp';
import { logSystemEvent } from '@/lib/logger';
import { armarMensajeSaldo, estaSenada, HORAS_LINK_SALDO, saldoPendiente } from '@/lib/cobro';
import { cargarDatosCobro, crearPreferencia, totalAprobado } from '@/lib/cobroServidor';

// POST { chat_id, id_reserva }: link para pagar el saldo (botón "Pagar saldo" de WhatsApp).
// Los rechazos responden 200 con un mensaje para el cliente, para que n8n lo reenvíe.
export async function POST(request: NextRequest) {
  const requestId = `EXT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const responder = (mensaje: string, link: string | null = null) =>
    NextResponse.json({ success: link != null, data: { mensaje, link } });

  let meta: Record<string, unknown> = {};
  try {
    if (!validarApiKeyN8n(request)) {
      return NextResponse.json({ success: false, error: 'API Key no válida' }, { status: 401 });
    }
    const body = (await request.json()) as { chat_id?: string; id_reserva?: number | string };
    const idReserva = Number(body.id_reserva);
    if (!body.chat_id || !Number.isInteger(idReserva) || idReserva <= 0) {
      return NextResponse.json({ success: false, error: 'Campos requeridos: chat_id, id_reserva' }, { status: 400 });
    }
    meta = { id_reserva: idReserva, chat_id: body.chat_id };

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error('Faltan variables de entorno de Supabase');
    const supabase = crearClienteWsp(url, key);

    const { data: reserva, error } = await supabase
      .from('reserva').select('*').eq('id_reserva', idReserva).maybeSingle();
    if (error) throw new Error(`Error al buscar la reserva: ${error.message}`);

    const datos = reserva ? await cargarDatosCobro(supabase, reserva) : null;
    // Un cliente solo puede pagar (y ver) sus propias reservas.
    if (!reserva || !datos || String(datos.cliente.chat_id) !== String(body.chat_id)) {
      return responder('No encontré esa reserva a tu nombre. Escribinos y la revisamos.');
    }

    const pagado = await totalAprobado(supabase, idReserva);
    if (!estaSenada(reserva, pagado)) {
      return responder(
        reserva.estado_reserva === 'confirmada'
          ? `✅ La reserva #${idReserva} no tiene saldo pendiente.`
          : `La reserva #${idReserva} ya no está vigente. Escribinos y la revisamos.`
      );
    }

    const desde = new Date();
    const hasta = new Date(desde.getTime() + HORAS_LINK_SALDO * 60 * 60 * 1000);
    const cobro = { ...datos, monto: saldoPendiente(reserva, pagado), esSaldo: true };
    const { id, link } = await crearPreferencia(cobro, desde, hasta);

    await logSystemEvent({
      level: 'info',
      source: 'reservas-external',
      event: 'PAYMENT_LINK_CREATED',
      message: 'Link de pago del saldo generado desde WhatsApp',
      requestId,
      metadata: { ...meta, preference_id: id, monto: cobro.monto },
    });
    return responder(armarMensajeSaldo(cobro, link), link);
  } catch (e) {
    await logSystemEvent({
      level: 'error',
      source: 'reservas-external',
      event: 'PAYMENT_LINK_ERROR',
      message: e instanceof Error ? e.message : 'Error interno del servidor',
      requestId,
      metadata: meta,
    });
    return responder('No pude generar el link en este momento 😔 Probá de nuevo en unos minutos.');
  }
}
