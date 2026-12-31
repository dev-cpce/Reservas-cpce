import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { validarApiKeyN8n } from '@/lib/auth/apiKeyN8n';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseKey) {
  throw new Error('Missing Supabase environment variables');
}

const supabase = createClient(supabaseUrl, supabaseKey);

function validateApiKey(request: NextRequest): boolean {
  return validarApiKeyN8n(request);
}

interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

export async function GET(request: NextRequest) {
  try {
    // ========================================================
    // 1. Validar API Key
    // ========================================================

    if (!validateApiKey(request)) {
      return NextResponse.json<ApiResponse>(
        {
          success: false,
          error: 'API Key no válida',
        },
        { status: 401 }
      );
    }

    // ========================================================
    // 2. Obtener parámetros
    // ========================================================

    const { searchParams } = new URL(request.url);

    const chatId = searchParams.get('chat_id');

    const todasLasReservas =
      searchParams.get('todas') === 'true';

    if (!chatId) {
      return NextResponse.json<ApiResponse>(
        {
          success: false,
          error: 'El parámetro chat_id es requerido',
        },
        { status: 400 }
      );
    }

    // ========================================================
    // 3. Obtener fecha actual de Argentina
    // ========================================================

    const ahora = new Date();

    const fechaArgentina = new Date(
      ahora.getTime() - 3 * 60 * 60 * 1000
    );

    const fechaActual = fechaArgentina
      .toISOString()
      .split('T')[0];

    // ========================================================
    // 4. Buscar cliente
    // ========================================================

    const { data: cliente, error: clienteError } =
      await supabase
        .from('cliente')
        .select(
          `
          id_cliente,
          nombre,
          apellido,
          telefono,
          chat_id
          `
        )
        .eq('chat_id', chatId)
        .single();

    if (clienteError) {
      if (clienteError.code === 'PGRST116') {
        return NextResponse.json<ApiResponse>(
          {
            success: false,
            error:
              'Cliente no encontrado con el chat_id proporcionado',
          },
          { status: 404 }
        );
      }

      return NextResponse.json<ApiResponse>(
        {
          success: false,
          error:
            `Error al buscar cliente: ${clienteError.message}`,
        },
        { status: 500 }
      );
    }

    // ========================================================
    // 5. Buscar reservas del cliente
    // ========================================================

    let query = supabase
      .from('reserva')
      .select(
        `
        id_reserva,
        id_cliente,
        id_recurso,
        fecha_reserva,
        hora_inicio,
        hora_fin,
        duracion_minutos,
        estado_reserva,
        costo_reserva,
        costo_adicionales,
        precio_total,
        id_turno,
        inicio_local,
        fin_local,
        fecha_expiracion_pago,
        created_at,
        updated_at
        `
      )
      .eq('id_cliente', cliente.id_cliente)
      .in('estado_reserva', ['confirmada', 'pendiente']);

    // --------------------------------------------------------
    // Si no se solicitan todas, mostrar desde hoy en adelante
    // --------------------------------------------------------

    if (!todasLasReservas) {
      query = query.gte(
        'fecha_reserva',
        fechaActual
      );
    }

    const { data: reservas, error: reservasError } =
      await query
        .order('fecha_reserva', {
          ascending: true,
        })
        .order('hora_inicio', {
          ascending: true,
        });

    if (reservasError) {
      return NextResponse.json<ApiResponse>(
        {
          success: false,
          error:
            `Error al consultar las reservas: ${reservasError.message}`,
        },
        { status: 500 }
      );
    }

    // ========================================================
    // 6. Si no hay reservas
    // ========================================================

    if (!reservas || reservas.length === 0) {
      return NextResponse.json<ApiResponse>(
        {
          success: true,
          data: {
            cliente: {
              id: cliente.id_cliente,
              chat_id: cliente.chat_id,
              nombre: cliente.nombre,
              apellido: cliente.apellido,
              telefono: cliente.telefono,
            },
            total_reservas: 0,
            reservas: [],
          },
        },
        { status: 200 }
      );
    }

    // ========================================================
    // 7. Obtener IDs de recursos
    // ========================================================

    const recursoIds = [
      ...new Set(
        reservas
          .map((reserva) => reserva.id_recurso)
          .filter(
            (id): id is number =>
              typeof id === 'number'
          )
      ),
    ];

    // ========================================================
    // 8. Buscar recursos
    // ========================================================

    let recursosData: Array<{
      id_recurso: number;
      nombre: string;
      tipo_recurso: string | null;
      deporte: string | null;
      capacidad: number | null;
      estado: string | null;
      activo: boolean | null;
    }> = [];

    if (recursoIds.length > 0) {
      const {
        data,
        error: recursosError,
      } = await supabase
        .from('recurso')
        .select(
          `
          id_recurso,
          nombre,
          tipo_recurso,
          deporte,
          capacidad,
          estado,
          activo
          `
        )
        .in('id_recurso', recursoIds);

      if (recursosError) {
        return NextResponse.json<ApiResponse>(
          {
            success: false,
            error:
              `Error al consultar los recursos: ${recursosError.message}`,
          },
          { status: 500 }
        );
      }

      recursosData = data || [];
    }

    // ========================================================
    // 8b. Turnos y adicionales (solo reservas por turno)
    // ========================================================

    const turnoIds = [
      ...new Set(
        reservas
          .map((reserva) => reserva.id_turno)
          .filter((id): id is number => typeof id === 'number')
      ),
    ];

    const turnosMap: Record<number, { nombre: string; codigo: string }> = {};
    const adicionalesPorReserva: Record<number, unknown[]> = {};

    if (turnoIds.length > 0) {
      const { data: turnosData, error: turnosError } = await supabase
        .from('turno_catalogo')
        .select('id_turno, codigo, nombre')
        .in('id_turno', turnoIds);

      if (turnosError) {
        return NextResponse.json<ApiResponse>(
          { success: false, error: `Error al consultar los turnos: ${turnosError.message}` },
          { status: 500 }
        );
      }

      (turnosData || []).forEach((turno) => {
        turnosMap[turno.id_turno] = { nombre: turno.nombre, codigo: turno.codigo };
      });

      const reservaIdsConTurno = reservas
        .filter((reserva) => reserva.id_turno)
        .map((reserva) => reserva.id_reserva);

      const { data: adicionalesData, error: adicionalesError } = await supabase
        .from('reserva_adicional')
        .select('id_reserva, cantidad, precio_unitario, subtotal, adicional(codigo, nombre)')
        .in('id_reserva', reservaIdsConTurno);

      if (adicionalesError) {
        return NextResponse.json<ApiResponse>(
          { success: false, error: `Error al consultar los adicionales: ${adicionalesError.message}` },
          { status: 500 }
        );
      }

      (adicionalesData || []).forEach((fila) => {
        (adicionalesPorReserva[fila.id_reserva] ||= []).push({
          adicional: fila.adicional,
          cantidad: fila.cantidad,
          precio_unitario: fila.precio_unitario,
          subtotal: fila.subtotal,
        });
      });
    }

    // ========================================================
    // 9. Crear mapa de recursos
    // ========================================================

    const recursosMap = recursosData.reduce(
      (acc, recurso) => {
        acc[recurso.id_recurso] = recurso;
        return acc;
      },
      {} as Record<
        number,
        {
          id_recurso: number;
          nombre: string;
          tipo_recurso: string | null;
          deporte: string | null;
          capacidad: number | null;
          estado: string | null;
          activo: boolean | null;
        }
      >
    );

    // ========================================================
    // 10. Formatear reservas
    // ========================================================

    // Pagos aprobados, para no mostrar como pendiente un saldo ya cobrado.
    const { data: pagos, error: pagosError } = await supabase
      .from('pago')
      .select('id_reserva, monto')
      .in('id_reserva', reservas.map((reserva) => reserva.id_reserva))
      .eq('estado_pago', 'aprobado');

    if (pagosError) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: `Error al consultar los pagos: ${pagosError.message}` },
        { status: 500 }
      );
    }

    const pagadoPorReserva: Record<number, number> = {};
    for (const pago of pagos ?? []) {
      pagadoPorReserva[pago.id_reserva] = (pagadoPorReserva[pago.id_reserva] ?? 0) + Number(pago.monto);
    }

    const reservasFormateadas = reservas.map(
      (reserva) => {
        const recursoInfo =
          reserva.id_recurso !== null
            ? recursosMap[reserva.id_recurso]
            : null;

        return {
          nro_reserva: reserva.id_reserva,

          fecha: reserva.fecha_reserva,

          hora_inicio: reserva.hora_inicio,

          hora_fin: reserva.hora_fin,

          duracion_minutos:
            reserva.duracion_minutos,

          id_recurso:
            reserva.id_recurso,

          recurso: recursoInfo
            ? {
                id_recurso:
                  recursoInfo.id_recurso,

                nombre:
                  recursoInfo.nombre,

                tipo_recurso:
                  recursoInfo.tipo_recurso,

                deporte:
                  recursoInfo.deporte,

                capacidad:
                  recursoInfo.capacidad,

                estado:
                  recursoInfo.estado,

                activo:
                  recursoInfo.activo,
              }
            : null,

          costo: reserva.costo_reserva,

          costo_adicionales: reserva.costo_adicionales,

          // costo = lo que se cobra al reservar (seña o total); saldo = lo que todavía falta pagar.
          precio_total: reserva.precio_total ?? reserva.costo_reserva,

          saldo: Math.max(
            Number(reserva.precio_total ?? reserva.costo_reserva) -
              Math.max(Number(reserva.costo_reserva), pagadoPorReserva[reserva.id_reserva] ?? 0),
            0
          ),

          turno: reserva.id_turno
            ? {
                id_turno: reserva.id_turno,
                ...(turnosMap[reserva.id_turno] ?? {}),
                inicio_local: reserva.inicio_local,
                fin_local: reserva.fin_local,
              }
            : null,

          adicionales: adicionalesPorReserva[reserva.id_reserva] ?? [],

          estado: reserva.estado_reserva,

          fecha_expiracion_pago:
            reserva.fecha_expiracion_pago,
        };
      }
    );

    // ========================================================
    // 11. Respuesta
    // ========================================================

    return NextResponse.json<ApiResponse>(
      {
        success: true,

        data: {
          cliente: {
            id: cliente.id_cliente,
            chat_id: cliente.chat_id,
            nombre: cliente.nombre,
            apellido: cliente.apellido,
            telefono: cliente.telefono,
          },

          total_reservas:
            reservasFormateadas.length,

          reservas:
            reservasFormateadas,
        },
      },
      { status: 200 }
    );
  } catch (error) {
    return NextResponse.json<ApiResponse>(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Error interno del servidor',
      },
      { status: 500 }
    );
  }
}