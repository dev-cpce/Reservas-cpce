import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { ApiResponse } from '@/types/api';
import { validarApiKeyN8n } from '@/lib/auth/apiKeyN8n';
import { calcularPrecioTurnoExterno } from '@/lib/externo/turnos';

function getSupabaseClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error('Faltan variables de entorno de Supabase');
  }

  return createClient(url, key);
}

// POST /api/external/precio
// Body: { chat_id, categoria, fecha, adicionales?: [{ codigo, cantidad }] }
// Devuelve el importe exacto (tarifa + adicionales) que cobraría crear_reserva_turno.
// Es solo una cotización: no crea ni bloquea nada. El bot debe mostrar estos importes
// y nunca calcular o inventar precios por su cuenta.
export async function POST(request: NextRequest) {
  try {
    if (!validarApiKeyN8n(request)) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: 'API Key no válida' },
        { status: 401 }
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json<ApiResponse>(
        { success: false, error: 'El cuerpo de la solicitud debe ser JSON.' },
        { status: 400 }
      );
    }

    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: 'El cuerpo de la solicitud no es válido.' },
        { status: 400 }
      );
    }

    const resultado = await calcularPrecioTurnoExterno(
      getSupabaseClient(),
      body as Record<string, unknown>
    );

    return NextResponse.json<ApiResponse>(resultado.body, { status: resultado.status });
  } catch (error) {
    return NextResponse.json<ApiResponse>(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Error interno del servidor',
      },
      { status: 500 }
    );
  }
}
