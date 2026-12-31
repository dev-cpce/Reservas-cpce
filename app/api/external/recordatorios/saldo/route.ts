import { NextRequest, NextResponse } from 'next/server';
import { validarApiKeyN8n } from '@/lib/auth/apiKeyN8n';
import { crearClienteWsp } from '@/lib/supabaseWsp';
import { logSystemEvent } from '@/lib/logger';
import { variablesRecordatorio, type FilaRecordatorioSaldo } from '@/lib/cobro';

function supabaseServicio() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Faltan variables de entorno de Supabase');
  return crearClienteWsp(url, key);
}

async function fallo(e: unknown) {
  const message = e instanceof Error ? e.message : 'Error interno del servidor';
  await logSystemEvent({
    level: 'error',
    source: 'recordatorios-external',
    event: 'RECORDATORIO_SALDO_ERROR',
    message,
    requestId: `EXT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
  });
  return NextResponse.json({ success: false, error: message }, { status: 500 });
}

const noAutorizado = () =>
  NextResponse.json({ success: false, error: 'API Key no válida' }, { status: 401 });

// GET: señadas a las que hay que recordarles el saldo, con las variables de la plantilla.
export async function GET(request: NextRequest) {
  if (!validarApiKeyN8n(request)) return noAutorizado();
  try {
    const { data, error } = await supabaseServicio().rpc('obtener_recordatorios_saldo', { p_horas: 72 });
    if (error) throw new Error(`Error al obtener recordatorios de saldo: ${error.message}`);
    const recordatorios = ((data ?? []) as FilaRecordatorioSaldo[]).map((fila) => ({
      id_reserva: fila.id_reserva,
      chat_id: fila.chat_id,
      variables: variablesRecordatorio(fila),
    }));
    return NextResponse.json({ success: true, data: { recordatorios } });
  } catch (e) {
    return fallo(e);
  }
}

// POST { id_reserva }: n8n lo llama después de enviar, así un envío fallido se reintenta.
export async function POST(request: NextRequest) {
  if (!validarApiKeyN8n(request)) return noAutorizado();
  try {
    const idReserva = Number(((await request.json()) as { id_reserva?: number }).id_reserva);
    if (!Number.isInteger(idReserva) || idReserva <= 0) {
      return NextResponse.json({ success: false, error: 'Campo requerido: id_reserva' }, { status: 400 });
    }
    const { error } = await supabaseServicio()
      .from('reserva')
      .update({ recordatorio_saldo_enviado_at: new Date().toISOString() })
      .eq('id_reserva', idReserva);
    if (error) throw new Error(`No se pudo marcar el recordatorio: ${error.message}`);
    return NextResponse.json({ success: true });
  } catch (e) {
    return fallo(e);
  }
}
