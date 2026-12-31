import { NextRequest, NextResponse } from 'next/server';
import { crearClienteWsp } from '@/lib/supabaseWsp';
import { ApiResponse } from '@/types/api';
import { logSystemEvent } from '@/lib/logger';
import { validarApiKeyN8n } from '@/lib/auth/apiKeyN8n';
import { calcularHoraFinPorDuracion } from '@/lib/recursoDisponibilidad';
import {
  crearReservaTurnoExterna,
  esSolicitudPorTurno,
} from '@/lib/externo/turnos';
import { clienteParaCambio, evaluarCambio } from '@/lib/externo/cambio';
import { aplicarCobroTotal } from '@/lib/cobroServidor';

function getSupabaseClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error('Faltan variables de entorno de Supabase');
  }

  return crearClienteWsp(url, key);
}

function validateApiKey(request: NextRequest) {
  return validarApiKeyN8n(request);
}

function jsonResponse<T>(status: number, payload: ApiResponse<T>) {
  return NextResponse.json(payload, { status });
}

interface CrearReservaExternalRequest {
  chat_id: string;
  id_recurso: number;
  fecha_reserva: string;
  hora_inicio: string;
  duracion_minutos: 90 | 120;
  codigo_voucher?: string | null;
  // Cambio de horario confirmado: reserva pendiente que se reemplaza.
  reemplaza_id?: number | string | null;
}

interface ActualizarReservaExternalRequest {
  chat_id: string;
  id_reserva: number;
  estado_reserva: 'pendiente' | 'confirmada' | 'cancelada';
}

// Valida el formato HH:MM; el cálculo del fin (incluyendo el cruce de medianoche hacia
// "00:00"/"01:00" del día siguiente) se delega en `calcularHoraFinPorDuracion`, compartida
// con el resto de la app para no duplicar la regla de negocio.
function calcularHoraFin(
  horaInicio: string,
  duracionMinutos: number
): string | null {
  const match = /^(\d{2}):(\d{2})$/.exec(horaInicio);

  if (!match) {
    return null;
  }

  const horas = Number(match[1]);
  const minutos = Number(match[2]);

  if (
    horas < 0 ||
    horas > 23 ||
    minutos < 0 ||
    minutos > 59
  ) {
    return null;
  }

  return calcularHoraFinPorDuracion(horaInicio, duracionMinutos);
}

export async function GET(request: NextRequest) {
  try {
    if (!validateApiKey(request)) {
      return jsonResponse(401, {
        success: false,
        error: 'API Key no válida',
      });
    }

    // --------------------------------------------------------
    // 1. Obtener id_reserva desde los parámetros
    // --------------------------------------------------------

    const { searchParams } = new URL(request.url);
    const idReservaParam = searchParams.get('id_reserva');

    if (!idReservaParam) {
      return jsonResponse(400, {
        success: false,
        error: 'Debe indicar el parámetro id_reserva.',
      });
    }

    const idReserva = Number(idReservaParam);

    if (!Number.isInteger(idReserva) || idReserva <= 0) {
      return jsonResponse(400, {
        success: false,
        error: 'id_reserva debe ser un número entero positivo.',
      });
    }

    const supabase = getSupabaseClient();

    // --------------------------------------------------------
    // 2. Buscar reserva
    // --------------------------------------------------------

    const { data: reserva, error: reservaError } = await supabase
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
        costo_base,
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
      .eq('id_reserva', idReserva)
      .maybeSingle();

    if (reservaError) {
      return jsonResponse(500, {
        success: false,
        error: `Error al buscar la reserva: ${reservaError.message}`,
      });
    }

    if (!reserva) {
      return jsonResponse(404, {
        success: false,
        error: 'Reserva no encontrada.',
      });
    }

    // --------------------------------------------------------
    // 3. Buscar cliente asociado
    // --------------------------------------------------------

    const { data: cliente, error: clienteError } = await supabase
      .from('cliente')
      .select(
        `
        id_cliente,
        nombre,
        apellido,
        telefono,
        chat_id,
        tipo_cliente
        `
      )
      .eq('id_cliente', reserva.id_cliente)
      .maybeSingle();

    if (clienteError) {
      return jsonResponse(500, {
        success: false,
        error: `Error al buscar el cliente de la reserva: ${clienteError.message}`,
      });
    }

    if (!cliente) {
      return jsonResponse(404, {
        success: false,
        error: 'No se encontró el cliente asociado a la reserva.',
      });
    }

    // --------------------------------------------------------
    // 4. Buscar recurso asociado
    // --------------------------------------------------------

    const { data: recurso, error: recursoError } = await supabase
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
      .eq('id_recurso', reserva.id_recurso)
      .maybeSingle();

    if (recursoError) {
      return jsonResponse(500, {
        success: false,
        error: `Error al buscar el recurso de la reserva: ${recursoError.message}`,
      });
    }

    // --------------------------------------------------------
    // 4b. Turno y adicionales (solo reservas por turno)
    // --------------------------------------------------------

    let turno: { id_turno: number; codigo: string; nombre: string; hora_inicio: string; hora_fin: string } | null = null;
    let adicionales: unknown[] = [];

    if (reserva.id_turno) {
      const { data: turnoData } = await supabase
        .from('turno_catalogo')
        .select('id_turno, codigo, nombre, hora_inicio, hora_fin')
        .eq('id_turno', reserva.id_turno)
        .maybeSingle();
      turno = turnoData ?? null;

      const { data: adicionalesData, error: adicionalesError } = await supabase
        .from('reserva_adicional')
        .select('cantidad, precio_unitario, subtotal, adicional(codigo, nombre)')
        .eq('id_reserva', idReserva);

      if (adicionalesError) {
        return jsonResponse(500, {
          success: false,
          error: `Error al buscar los adicionales de la reserva: ${adicionalesError.message}`,
        });
      }
      adicionales = adicionalesData ?? [];
    }

    const { data: pagosAprobados, error: pagosError } = await supabase
      .from('pago')
      .select('monto')
      .eq('id_reserva', idReserva)
      .eq('estado_pago', 'aprobado');

    if (pagosError) {
      return jsonResponse(500, {
        success: false,
        error: `Error al buscar los pagos de la reserva: ${pagosError.message}`,
      });
    }
    const pagado = (pagosAprobados ?? []).reduce((suma, p) => suma + Number(p.monto), 0);

    // --------------------------------------------------------
    // 5. Respuesta
    // --------------------------------------------------------

    return jsonResponse(200, {
      success: true,
      data: {
        ...reserva,
        // costo_reserva = pago inicial (seña o total); saldo = lo que todavía falta cobrar.
        saldo: Math.max(
          Number(reserva.precio_total ?? reserva.costo_reserva) -
            Math.max(Number(reserva.costo_reserva), pagado),
          0
        ),
        turno,
        adicionales,

        cliente: {
          id_cliente: cliente.id_cliente,
          nombre: cliente.nombre,
          apellido: cliente.apellido,
          telefono: cliente.telefono,
          chat_id: cliente.chat_id,
          tipo_cliente: cliente.tipo_cliente,
        },

        recurso: recurso
          ? {
              id_recurso: recurso.id_recurso,
              nombre: recurso.nombre,
              tipo_recurso: recurso.tipo_recurso,
              deporte: recurso.deporte,
              capacidad: recurso.capacidad,
              estado: recurso.estado,
              activo: recurso.activo,
            }
          : null,
      },
      message: 'Reserva obtenida correctamente.',
    });
  } catch (e) {
    return jsonResponse(500, {
      success: false,
      error:
        e instanceof Error
          ? e.message
          : 'Error interno del servidor',
    });
  }
}



// ============================================================
// POST — Crear reserva desde n8n
// ============================================================

// Un cambio responde igual que un alta, más el número de la reserva reemplazada.
// Si no se pudo hacer, el cliente tiene que saber que la anterior sigue en pie.
function responderCambio(status: number, payload: ApiResponse, reemplazaId: number) {
  if (!reemplazaId) return jsonResponse(status, payload);
  const data = (payload.data ?? {}) as Record<string, unknown>;
  return NextResponse.json(
    {
      ...payload,
      data: payload.success
        ? { ...data, reemplazada: reemplazaId }
        : {
            ...data,
            // Código propio: el workflow no debe tratarlo como un alta sin lugar.
            error_code: 'CAMBIO_FALLIDO',
            mensaje_cliente: 'No pude hacer el cambio 😔 Si tu reserva anterior seguía pendiente, se mantiene igual y podés pagarla con el enlace que te envié.',
          },
    },
    { status }
  );
}

export async function POST(request: NextRequest) {
  const requestId = `EXT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  try {
    if (!validateApiKey(request)) {
       await logSystemEvent({
        level: 'warning',
        source: 'reservas-external',
        event: 'RESERVA_EXTERNAL_UNAUTHORIZED',
        message: 'Intento de creación de reserva con API Key inválida',
        requestId,
      });
      return jsonResponse(401, {
        success: false,
        error: 'API Key no válida',
      });
    }

    const body: CrearReservaExternalRequest = await request.json();
    const reemplazaId = Number(body.reemplaza_id) || 0;

    // Si el pedido se pisa con una reserva del mismo cliente, se le pregunta antes.
    if (!reemplazaId) {
      const cambio = await evaluarCambio(
        getSupabaseClient(),
        body as unknown as Record<string, unknown>,
        body.hora_inicio && body.duracion_minutos
          ? calcularHoraFin(body.hora_inicio, body.duracion_minutos)
          : null
      );
      if (cambio) return jsonResponse(cambio.status, cambio.body);
    }

    const supabaseAlta = () =>
      reemplazaId ? clienteParaCambio(getSupabaseClient(), reemplazaId) : getSupabaseClient();

    // Salón Grande / Salón Chico / Quinchos: reserva por turno. Toda la validación
    // definitiva (acceso de socios, exclusividad diaria, asignación de unidad e
    // importes) ocurre en la función crear_reserva_turno de Supabase.
    if (esSolicitudPorTurno(body)) {
      const resultadoTurno = await crearReservaTurnoExterna(
        supabaseAlta(),
        body as unknown as Record<string, unknown>,
        async (evento) => {
          await logSystemEvent({ ...evento, source: 'reservas-external', requestId });
        }
      );
      const creada = resultadoTurno.body;
      if (creada.success) {
        const datos = creada.data as Parameters<typeof aplicarCobroTotal>[1] & {
          fecha_reserva: string;
          turno: { hora_inicio: string };
          monto_a_pagar: unknown;
        };
        const ajustada = await aplicarCobroTotal(
          getSupabaseClient(),
          { ...datos, hora_inicio: datos.turno.hora_inicio },
          datos.fecha_reserva
        );
        creada.data = { ...ajustada, monto_a_pagar: ajustada.costo_reserva ?? datos.monto_a_pagar };
      }
      return responderCambio(resultadoTurno.status, creada, reemplazaId);
    }

    // --------------------------------------------------------
    // 1. Validar datos recibidos
    // --------------------------------------------------------

    if (
      !body.chat_id ||
      !body.id_recurso ||
      !body.fecha_reserva ||
      !body.hora_inicio ||
      !body.duracion_minutos
    ) {
      return jsonResponse(400, {
        success: false,
        error:
          'Campos requeridos: chat_id, id_recurso, fecha_reserva, hora_inicio, duracion_minutos',
      });
    }

    if (![90, 120].includes(body.duracion_minutos)) {
      return jsonResponse(400, {
        success: false,
        error: 'La duración debe ser de 90 o 120 minutos.',
      });
    }

    const horaFin = calcularHoraFin(
      body.hora_inicio,
      body.duracion_minutos
    );

    if (!horaFin) {
      return jsonResponse(400, {
        success: false,
        error: 'La hora de inicio o la duración generan un horario inválido.',
      });
    }

    const supabase = supabaseAlta();

    // --------------------------------------------------------
    // 2. Buscar cliente por chat_id
    // --------------------------------------------------------

    const { data: cliente, error: clienteError } = await supabase
      .from('cliente')
      .select(
        'id_cliente, nombre, apellido, telefono, chat_id, tipo_cliente'
      )
      .eq('chat_id', body.chat_id)
      .maybeSingle();

    if (clienteError) {
      return jsonResponse(500, {
        success: false,
        error: `Error al buscar el cliente: ${clienteError.message}`,
      });
    }

    if (!cliente) {
      return jsonResponse(404, {
        success: false,
        error: 'Cliente no encontrado. Debe registrarse primero.',
      });
    }

    // --------------------------------------------------------
    // 3. Buscar recurso
    // --------------------------------------------------------

    const { data: recurso, error: recursoError } = await supabase
      .from('recurso')
      .select(
        'id_recurso, nombre, tipo_recurso, deporte, capacidad, estado, activo, id_categoria'
      )
      .eq('id_recurso', body.id_recurso)
      .maybeSingle();

    if (recursoError) {
      return jsonResponse(500, {
        success: false,
        error: `Error al buscar el recurso: ${recursoError.message}`,
      });
    }

    if (!recurso) {
      return jsonResponse(404, {
        success: false,
        error: 'El recurso solicitado no existe.',
      });
    }

    if (!recurso.activo || recurso.estado !== 'DISPONIBLE') {
      return jsonResponse(409, {
        success: false,
        error: 'El recurso no está disponible para realizar reservas.',
      });
    }

    // Las unidades de salones y quinchos no se reservan por id_recurso + duración:
    // el cliente elige categoría y turno y la base asigna la unidad.
    if (recurso.id_categoria) {
      const { data: categoriaRecurso } = await supabase
        .from('recurso_categoria')
        .select('modo_reserva')
        .eq('id_categoria', recurso.id_categoria)
        .maybeSingle();

      if (categoriaRecurso?.modo_reserva === 'TURNO') {
        return jsonResponse(400, {
          success: false,
          error:
            'Este recurso se reserva por turno: enviá categoria, fecha_reserva y turno (o id_turno).',
        });
      }
    }

    // --------------------------------------------------------
    // 4. Precio
    // --------------------------------------------------------
    // n8n NO manda el precio. La base (calcular_precio_reserva, invocada
    // dentro de crear_reserva_recurso) determina tarifa + descuento según
    // recurso + tipo de cliente + duración + fecha_reserva.
    // --------------------------------------------------------

    // --------------------------------------------------------
    // 5. Crear reserva mediante RPC
    // --------------------------------------------------------
    // La RPC vuelve a verificar:
    // - recurso disponible
    // - conflictos con otras reservas
    // - reservas pendientes todavía vigentes
    // - bloqueos administrativos
    // - concurrencia
    //
    // Además calcula el precio y establece:
    // - costo > 0: pendiente + fecha_expiracion_pago
    // - costo = 0 (descuento 100%): confirmada, sin vencimiento de pago
    // --------------------------------------------------------

    const codigoVoucher =
      !reemplazaId && typeof body.codigo_voucher === 'string'
        ? body.codigo_voucher.trim()
        : '';

    // Con voucher, la validación y el consumo del cupo ocurren dentro de
    // crear_reserva_con_voucher (única función transaccional). Esta ruta no decide nada.
    const { data: resultadoRpc, error: rpcError } = codigoVoucher
      ? await supabase.rpc('crear_reserva_con_voucher', {
          p_chat_id: body.chat_id,
          p_codigo: codigoVoucher,
          p_id_recurso: body.id_recurso,
          p_fecha_reserva: body.fecha_reserva,
          p_hora_inicio: body.hora_inicio,
          p_duracion_minutos: body.duracion_minutos,
        })
      : await supabase.rpc('crear_reserva_recurso', {
          p_id_cliente: cliente.id_cliente,
          p_id_recurso: body.id_recurso,
          p_fecha_reserva: body.fecha_reserva,
          p_hora_inicio: body.hora_inicio,
          p_hora_fin: horaFin,
          p_duracion_minutos: body.duracion_minutos,
        });

    if (rpcError) {
      await logSystemEvent({
        level: 'error',
        source: 'reservas-external',
        event: 'RESERVA_EXTERNAL_ERROR',
        message: `Error al crear la reserva: ${rpcError.message}`,
        requestId,
        metadata: {
          id_cliente: cliente.id_cliente,
          chat_id: body.chat_id,
          id_recurso: body.id_recurso,
          fecha_reserva: body.fecha_reserva,
          hora_inicio: body.hora_inicio,
          hora_fin: horaFin,
          duracion_minutos: body.duracion_minutos,
        },
      });

      return jsonResponse(500, {
        success: false,
        error: `Error al crear la reserva: ${rpcError.message}`,
      });
    }
    
    if (!resultadoRpc?.success) {
      const errorCode = resultadoRpc?.error_code;

      let status = 409;

      if (
        errorCode === 'DURACION_INVALIDA' ||
        errorCode === 'HORARIO_INVALIDO'
      ) {
        status = 400;
      }

      if (errorCode === 'RECURSO_NO_DISPONIBLE') {
        status = 409;
      }

      if (errorCode === 'VOUCHER_BLOQUEADO_TEMPORALMENTE') {
        status = 429;
      } else if (
        typeof errorCode === 'string' &&
        errorCode.startsWith('VOUCHER_')
      ) {
        status = 422;
      }
      
      await logSystemEvent({
        level: 'warning',
        source: 'reservas-external',
        event: 'RESERVA_EXTERNAL_REJECTED',
        message:
          resultadoRpc?.message ||
          'La reserva fue rechazada por la RPC',
        requestId,
        metadata: {
          error_code: errorCode,
          id_cliente: cliente.id_cliente,
          chat_id: body.chat_id,
          id_recurso: body.id_recurso,
          fecha_reserva: body.fecha_reserva,
          hora_inicio: body.hora_inicio,
          hora_fin: horaFin,
          duracion_minutos: body.duracion_minutos,
        },
      });

      return responderCambio(status, {
        success: false,
        error:
          resultadoRpc?.message ||
          'No fue posible crear la reserva.',
        data: resultadoRpc,
      }, reemplazaId);
    }

    const idReserva = resultadoRpc.id_reserva;
    const costoReserva = Number(resultadoRpc.costo_reserva);
    const requierePago = resultadoRpc.requiere_pago !== false;

    await logSystemEvent({
    level: 'info',
    source: 'reservas-external',
    event: 'RESERVA_EXTERNAL_CREATED',
    message: 'Reserva creada correctamente desde n8n',
    requestId,
    metadata: {
      id_reserva: idReserva,
      id_cliente: cliente.id_cliente,
      chat_id: body.chat_id,
      id_recurso: body.id_recurso,
      fecha_reserva: body.fecha_reserva,
      hora_inicio: body.hora_inicio,
      hora_fin: horaFin,
      duracion_minutos: body.duracion_minutos,
      tipo_cliente: cliente.tipo_cliente,
      costo_reserva: costoReserva,
    },
  });

    // --------------------------------------------------------
    // 6. Obtener la reserva creada
    // --------------------------------------------------------

    const { data: reserva, error: reservaError } = await supabase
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
        costo_base,
        monto_descuento,
        id_descuento,
        id_voucher,
        fecha_expiracion_pago,
        created_at,
        updated_at
        `
      )
      .eq('id_reserva', idReserva)
      .single();

    if (reservaError || !reserva) {
      return jsonResponse(500, {
        success: false,
        error:
          'La reserva fue creada pero no se pudo recuperar su información.',
      });
    }

    // --------------------------------------------------------
    // 7. Respuesta para n8n
    // --------------------------------------------------------

    return responderCambio(200, {
      success: true,
      data: {
        ...reserva,
        cliente: {
          id_cliente: cliente.id_cliente,
          nombre: cliente.nombre,
          apellido: cliente.apellido,
          telefono: cliente.telefono,
          chat_id: cliente.chat_id,
          tipo_cliente: cliente.tipo_cliente,
        },
        recurso: {
          id_recurso: recurso.id_recurso,
          nombre: recurso.nombre,
          tipo_recurso: recurso.tipo_recurso,
          deporte: recurso.deporte,
          capacidad: recurso.capacidad,
        },
        tarifa: {
          tipo_cliente: cliente.tipo_cliente,
          duracion_minutos: body.duracion_minutos,
          precio: reserva.costo_base ?? costoReserva,
        },
        // n8n debe omitir el link de Mercado Pago cuando requiere_pago es false.
        requiere_pago: requierePago,
        voucher: resultadoRpc.voucher === true,
        voucher_usos_restantes_mes: resultadoRpc.usos_restantes_mes ?? null,
      },
      message: !requierePago && resultadoRpc.voucher === true
        ? `Reserva confirmada con voucher para ${cliente.nombre} ${cliente.apellido}. No requiere pago.`
        : requierePago
        ? `Reserva creada exitosamente para ${cliente.nombre} ${cliente.apellido}. ` +
          `Tiene 10 minutos para completar el pago.`
        : `Reserva confirmada para ${cliente.nombre} ${cliente.apellido}. No requiere pago.`,
    }, reemplazaId);
    } catch (e) {
      await logSystemEvent({
        level: 'error',
        source: 'reservas-external',
        event: 'RESERVA_EXTERNAL_ERROR',
        message:
          e instanceof Error
            ? e.message
            : 'Error interno del servidor',
        requestId,
      });

      return jsonResponse(500, {
        success: false,
        error:
          e instanceof Error
            ? e.message
            : 'Error interno del servidor',
      });
    }

}

// ============================================================
// PUT — Confirmar / cancelar reserva desde n8n
// ============================================================

export async function PUT(request: NextRequest) {
  const requestId = `EXT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  let metaPut: Record<string, unknown> = { origen: 'n8n' };

  // Registra y responde un rechazo (4xx -> warning) o un fallo (5xx -> error).
  const fallar = async (
    status: number,
    error: string,
    extra: Record<string, unknown> = {}
  ) => {
    await logSystemEvent({
      level: status >= 500 ? 'error' : 'warning',
      source: 'reservas-external',
      event:
        status >= 500
          ? 'RESERVA_EXTERNAL_UPDATE_ERROR'
          : 'RESERVA_EXTERNAL_UPDATE_REJECTED',
      message: error,
      requestId,
      metadata: { ...metaPut, ...extra, http_status: status },
    });

    return jsonResponse(status, { success: false, error });
  };

  try {
    if (!validateApiKey(request)) {
      await logSystemEvent({
        level: 'warning',
        source: 'reservas-external',
        event: 'RESERVA_EXTERNAL_UNAUTHORIZED',
        message: 'Intento de actualización de reserva con API Key inválida',
        requestId,
      });
      return jsonResponse(401, {
        success: false,
        error: 'API Key no válida',
      });
    }

    const body: ActualizarReservaExternalRequest =
      await request.json();

    metaPut = {
      origen: 'n8n',
      id_reserva: body.id_reserva,
      estado_nuevo: body.estado_reserva,
    };

    // --------------------------------------------------------
    // 1. Validar datos
    // --------------------------------------------------------

    if (!body.chat_id || !body.id_reserva || !body.estado_reserva) {
      return fallar(
        400,
        'Campos requeridos: chat_id, id_reserva, estado_reserva'
      );
    }

    if (
      !['pendiente', 'confirmada', 'cancelada'].includes(
        body.estado_reserva
      )
    ) {
      return fallar(
        400,
        'estado_reserva debe ser: pendiente, confirmada o cancelada'
      );
    }

    const supabase = getSupabaseClient();

    // --------------------------------------------------------
    // 2. Buscar cliente por chat_id
    // --------------------------------------------------------

    const { data: cliente, error: clienteError } = await supabase
      .from('cliente')
      .select(
        'id_cliente, nombre, apellido, telefono, chat_id'
      )
      .eq('chat_id', body.chat_id)
      .maybeSingle();

    if (clienteError) {
      return fallar(500, `Error al buscar el cliente: ${clienteError.message}`);
    }

    if (!cliente) {
      return fallar(404, 'Cliente no encontrado.');
    }

    metaPut = { ...metaPut, id_cliente: cliente.id_cliente };

    // --------------------------------------------------------
    // 3. Buscar reserva
    // --------------------------------------------------------

    const { data: reservaExistente, error: buscarError } =
      await supabase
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
          fecha_expiracion_pago
          `
        )
        .eq('id_reserva', body.id_reserva)
        .maybeSingle();

    if (buscarError) {
      return fallar(500, `Error al buscar la reserva: ${buscarError.message}`);
    }

    if (!reservaExistente) {
      return fallar(404, 'Reserva no encontrada.');
    }

    metaPut = { ...metaPut, estado_anterior: reservaExistente.estado_reserva };

    // --------------------------------------------------------
    // 4. Verificar propiedad de la reserva
    // --------------------------------------------------------
    // Un cliente NO puede modificar la reserva de otro cliente.
    // --------------------------------------------------------

    if (reservaExistente.id_cliente !== cliente.id_cliente) {
      return fallar(403, 'No tenés permisos para modificar esta reserva.');
    }

    // --------------------------------------------------------
    // 5. Validar transición de estado
    // --------------------------------------------------------

    if (
      body.estado_reserva === 'confirmada' &&
      reservaExistente.estado_reserva !== 'pendiente'
    ) {
      return fallar(409, 'Solo se puede confirmar una reserva que está pendiente.');
    }

    if (
      body.estado_reserva === 'cancelada' &&
      reservaExistente.estado_reserva === 'cancelada'
    ) {
      return fallar(409, 'La reserva ya está cancelada.');
    }

    if (
      body.estado_reserva === 'pendiente' &&
      reservaExistente.estado_reserva !== 'pendiente'
    ) {
      return fallar(
        409,
        'No se puede volver una reserva existente al estado pendiente.'
      );
    }

    // --------------------------------------------------------
    // 6. Actualizar estado
    // --------------------------------------------------------

    const nuevosDatos: {
      estado_reserva:
        | 'pendiente'
        | 'confirmada'
        | 'cancelada';
      updated_at: string;
      fecha_expiracion_pago?: string | null;
    } = {
      estado_reserva: body.estado_reserva,
      updated_at: new Date().toISOString(),
    };

    // Si se confirma o cancela, deja de tener sentido mantener
    // la expiración de pago pendiente.
    if (
      body.estado_reserva === 'confirmada' ||
      body.estado_reserva === 'cancelada'
    ) {
      nuevosDatos.fecha_expiracion_pago = null;
    }

    const { data: reservaActualizada, error: actualizarError } =
      await supabase
        .from('reserva')
        .update(nuevosDatos)
        .eq('id_reserva', body.id_reserva)
        .eq('id_cliente', cliente.id_cliente)
        // Evita pisar un cambio concurrente (p. ej. autocancelación) con datos leídos antes.
        .eq('estado_reserva', reservaExistente.estado_reserva)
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
          fecha_expiracion_pago,
          created_at,
          updated_at
          `
        )
        .maybeSingle();

    if (actualizarError) {
      return fallar(
        500,
        `Error al actualizar el estado de la reserva: ${actualizarError.message}`
      );
    }

    if (!reservaActualizada) {
      return fallar(
        409,
        'La reserva cambió de estado mientras se procesaba la solicitud.',
        { motivo: 'conflicto_concurrencia' }
      );
    }

    await logSystemEvent({
      level: 'info',
      source: 'reservas-external',
      event:
        body.estado_reserva === 'cancelada'
          ? 'RESERVA_EXTERNAL_CANCELLED'
          : body.estado_reserva === 'confirmada'
            ? 'RESERVA_EXTERNAL_CONFIRMED'
            : 'RESERVA_EXTERNAL_UPDATED',
      message: `Reserva actualizada a ${body.estado_reserva} desde n8n`,
      requestId,
      metadata: {
        ...metaPut,
        id_recurso: reservaActualizada.id_recurso,
        fecha_reserva: reservaActualizada.fecha_reserva,
        hora_inicio: reservaActualizada.hora_inicio,
        motivo: 'solicitud_n8n',
      },
    });

    // --------------------------------------------------------
    // 7. Buscar recurso asociado a la reserva
    // --------------------------------------------------------

    const { data: recurso, error: recursoError } = await supabase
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
      .eq('id_recurso', reservaActualizada.id_recurso)
      .maybeSingle();

    if (recursoError) {
      return fallar(
        500,
        `Error al buscar el recurso de la reserva: ${recursoError.message}`,
        { etapa: 'post_actualizacion' }
      );
    }

    // --------------------------------------------------------
    // 8. Devolver reserva actualizada + cliente + recurso
    // --------------------------------------------------------

    return jsonResponse(200, {
      success: true,
      data: {
        ...reservaActualizada,

        cliente: {
          id_cliente: cliente.id_cliente,
          nombre: cliente.nombre,
          apellido: cliente.apellido,
          telefono: cliente.telefono,
          chat_id: cliente.chat_id,
        },

        recurso: recurso
          ? {
              id_recurso: recurso.id_recurso,
              nombre: recurso.nombre,
              tipo_recurso: recurso.tipo_recurso,
              deporte: recurso.deporte,
              capacidad: recurso.capacidad,
              estado: recurso.estado,
              activo: recurso.activo,
            }
          : null,
      },
      message:
        `Estado de reserva actualizado a: ${body.estado_reserva}`,
    });
  } catch (e) {
    return fallar(
      500,
      e instanceof Error ? e.message : 'Error interno del servidor'
    );
  }
}