'use server';

import { createServerComponentClient } from '@supabase/auth-helpers-nextjs';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';

import { Recurso, NuevaReservaRecursoInput, PrecioReserva, OpcionesCancelacionReserva } from '@/types';
import type {
  AdicionalSolicitado,
  CategoriaTurno,
  DisponibilidadTurnos,
  NuevaReservaTurnoInput,
  PrecioTurno,
  ReservaTurnoCreada,
  ResultadoTurno,
  TurnoCatalogo,
} from '@/types/turnos';
import {
  DURACIONES_VALIDAS_MINUTOS,
  esDuracionValida,
  calcularHoraFinPorDuracion,
  haySolapamientoDeHorarios,
  haySolapamientoEntreFechas,
  expandirRangoBloqueo,
  sumarDiasAFecha,
  reservaBloqueaRecurso,
  horaAMinutos,
  puntoRelativoA
} from '@/lib/recursoDisponibilidad';
import { estaSenada, saldoPendiente } from '@/lib/cobro';
import { aplicarCobroTotal, totalAprobado } from '@/lib/cobroServidor';
import type { TurnoEstadoDashboard } from '@/types/dashboard';
import { tienePermisoUsuario } from '@/lib/auth/tienePermisoUsuario';
import { obtenerPerfil } from '@/lib/auth/obtenerPerfil';
import { logSystemEvent } from '@/lib/logger';

function obtenerFechaLocal(fecha: Date): string {
  return fecha.getFullYear() + '-' + 
         String(fecha.getMonth() + 1).padStart(2, '0') + '-' + 
         String(fecha.getDate()).padStart(2, '0');
}

async function cargarRelacionesReservas(
  supabase: ReturnType<typeof createServerComponentClient>,
  reservas: Array<{ id_cliente: number; id_recurso?: number | null }>
) {
  const clientes = new Map<number, { nombre: string; apellido: string | null }>();
  const recursos = new Map<number, { nombre: string; tipo_recurso: string | null; deporte: string | null }>();

  // id_recurso puede ser NULL (Number(null) === 0 es finito, por eso se
  // excluyen null/undefined explícitamente en vez de confiar solo en Number.isFinite).
  const esIdValido = (id: unknown): id is number => typeof id === 'number' && Number.isFinite(id);

  const idsCliente = Array.from(new Set(reservas.map(reserva => reserva.id_cliente).filter(esIdValido)));
  const idsRecurso = Array.from(new Set(reservas.map(reserva => reserva.id_recurso).filter(esIdValido)));

  if (idsCliente.length > 0) {
    const { data } = await supabase
      .from('cliente')
      .select('id_cliente, nombre, apellido')
      .in('id_cliente', idsCliente);

    data?.forEach(cliente => {
      clientes.set(cliente.id_cliente, {
        nombre: cliente.nombre,
        apellido: cliente.apellido
      });
    });
  }

  if (idsRecurso.length > 0) {
    const { data } = await supabase
      .from('recurso')
      .select('id_recurso, nombre, tipo_recurso, deporte')
      .in('id_recurso', idsRecurso);

    data?.forEach(recurso => {
      recursos.set(recurso.id_recurso, {
        nombre: recurso.nombre,
        tipo_recurso: recurso.tipo_recurso,
        deporte: recurso.deporte
      });
    });
  }

  return { clientes, recursos };
}

// true si la unidad pertenece a una categoría que se reserva por turno (salón / quincho).
async function recursoSeReservaPorTurno(
  supabase: ReturnType<typeof createServerComponentClient>,
  idRecurso: number
): Promise<boolean> {
  const { data: recurso } = await supabase
    .from('recurso')
    .select('id_categoria')
    .eq('id_recurso', idRecurso)
    .maybeSingle();

  if (!recurso?.id_categoria) return false;

  const { data: categoria } = await supabase
    .from('recurso_categoria')
    .select('modo_reserva')
    .eq('id_categoria', recurso.id_categoria)
    .maybeSingle();

  return categoria?.modo_reserva === 'TURNO';
}

const verificarConectividad = async (supabase: ReturnType<typeof createServerComponentClient>) => {
  try {
    const { data: session, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !session.session) {
      throw new Error('No hay sesión activa. Por favor, inicia sesión nuevamente.');
    }
    return true;
  } catch (error) {
    throw error;
  }
};

// Reasignar reservas ya confirmadas/canceladas con pago solo lo pueden hacer ADMIN y GERENCIA.
async function puedeReasignarReservas(): Promise<boolean> {
  const perfil = await obtenerPerfil();
  return perfil?.rol === 'ADMIN' || perfil?.rol === 'GERENCIA';
}

async function reservaTienePagoAprobado(
  supabase: ReturnType<typeof createServerComponentClient>,
  idReserva: number
): Promise<boolean> {
  const { data, error } = await supabase
    .from('pago')
    .select('id_pago')
    .eq('id_reserva', idReserva)
    .eq('estado_pago', 'aprobado')
    .limit(1);

  if (error) {
    throw new Error(`Error al verificar el pago de la reserva: ${error.message}`);
  }

  return (data?.length ?? 0) > 0;
}

// Obtener todas las reservas
export async function obtenerReservas() {
  try {
    const supabase = createServerComponentClient({ cookies });
    await verificarConectividad(supabase);
    const { data: reservas, error } = await supabase
      .from('reserva')
      .select('*');
      
    if (error) {
            if (error.message.includes('relation') && error.message.includes('does not exist')) {
        throw new Error('La tabla "reserva" no existe en la base de datos. Por favor, crea la estructura de la base de datos.');
      }
      
      throw new Error('Error al cargar las reservas: ' + error.message);
    }

    const filas = reservas || [];
    const { clientes, recursos } = await cargarRelacionesReservas(supabase, filas);

    const idsConPago = new Set<number>();
    const pagadoPorReserva = new Map<number, number>();
    const idsReservas = filas.map(r => r.id_reserva);
    if (idsReservas.length > 0) {
      const { data: pagos } = await supabase
        .from('pago')
        .select('id_reserva, monto')
        .eq('estado_pago', 'aprobado')
        .in('id_reserva', idsReservas);
      (pagos ?? []).forEach(p => {
        idsConPago.add(p.id_reserva);
        pagadoPorReserva.set(p.id_reserva, (pagadoPorReserva.get(p.id_reserva) ?? 0) + Number(p.monto));
      });
    }

    // Turno y adicionales de las reservas por turno (salones y quinchos).
    const turnos = new Map<number, { id_turno: number; nombre: string }>();
    const adicionalesPorReserva = new Map<number, { codigo: string; nombre: string; cantidad: number; subtotal: number }[]>();
    const idsConTurno = filas.filter(r => r.id_turno != null).map(r => r.id_reserva);

    if (idsConTurno.length > 0) {
      const { data: turnosData } = await supabase.from('turno_catalogo').select('id_turno, nombre');
      (turnosData ?? []).forEach(t => turnos.set(t.id_turno, t));

      const { data: adicionalesData } = await supabase
        .from('reserva_adicional')
        .select('id_reserva, cantidad, subtotal, adicional(codigo, nombre)')
        .in('id_reserva', idsConTurno);

      (adicionalesData ?? []).forEach(fila => {
        const adicional = (Array.isArray(fila.adicional) ? fila.adicional[0] : fila.adicional) as
          { codigo: string; nombre: string } | null;
        const lista = adicionalesPorReserva.get(fila.id_reserva) ?? [];
        lista.push({
          codigo: adicional?.codigo ?? '',
          nombre: adicional?.nombre ?? 'Adicional',
          cantidad: fila.cantidad,
          subtotal: Number(fila.subtotal),
        });
        adicionalesPorReserva.set(fila.id_reserva, lista);
      });
    }

    // Categoría de cada recurso, para filtrar por Salón Grande / Salón Chico / Quinchos.
    // Si estas consultas fallan, la lista carga igual (solo ese filtro queda vacío).
    const categoriaPorRecurso = new Map<number, string>();
    if (idsConTurno.length > 0) {
      const [{ data: categorias }, { data: recursosCategoria }] = await Promise.all([
        supabase.from('recurso_categoria').select('id_categoria, codigo'),
        supabase.from('recurso').select('id_recurso, id_categoria'),
      ]);
      const codigos = new Map<number, string>((categorias ?? []).map(c => [c.id_categoria, c.codigo]));
      (recursosCategoria ?? []).forEach(r => {
        const codigo = codigos.get(r.id_categoria);
        if (codigo) categoriaPorRecurso.set(r.id_recurso, codigo);
      });
    }

    return filas.map(reserva => ({
      ...reserva,
      categoria_codigo: categoriaPorRecurso.get(reserva.id_recurso) ?? null,
      tiene_pago_aprobado: idsConPago.has(reserva.id_reserva),
      monto_pagado: pagadoPorReserva.get(reserva.id_reserva) ?? 0,
      saldo_pendiente: saldoPendiente(reserva, pagadoPorReserva.get(reserva.id_reserva) ?? 0),
      senada: estaSenada(reserva, pagadoPorReserva.get(reserva.id_reserva) ?? 0),
      cliente: clientes.get(reserva.id_cliente) || null,
      recurso: recursos.get(reserva.id_recurso) || null,
      turno: reserva.id_turno != null ? turnos.get(reserva.id_turno) ?? null : null,
      adicionales: adicionalesPorReserva.get(reserva.id_reserva) ?? []
    }));
    
  } catch (error) {
        throw new Error('Error al cargar las reservas: ' + (error as Error).message);
  }
}

// Cambiar el estado de una reserva
export async function cambiarEstadoReserva(
  id: number,
  estado: string,
  opciones: OpcionesCancelacionReserva = {}
) {
  const requestId = `WEB-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const estadosValidos = [
    'pendiente',
    'confirmada',
    'cancelada',
    'completada',
  ];

  if (!estadosValidos.includes(estado)) {
    throw new Error('Estado de reserva no válido');
  }

  const perfil = await obtenerPerfil();
  const userId = perfil?.id ?? null;
  let estadoAnterior: string | null = null;

  const metadataBase = () => ({
    id_reserva: id,
    origen: 'web',
    estado_anterior: estadoAnterior,
    estado_nuevo: estado,
  });

  // Cancelar una reserva requiere permiso específico
  if (estado === 'cancelada') {
    const permitido = await tienePermisoUsuario('reservas.cancelar');

    if (!permitido) {
      await logSystemEvent({
        level: 'warning',
        source: 'reservas',
        event: 'RESERVA_STATUS_UNAUTHORIZED',
        message: 'Intento de cancelar una reserva sin permisos',
        requestId,
        userId,
        metadata: metadataBase(),
      });
      throw new Error('No tenés permisos para cancelar reservas.');
    }
  }

  // Confirmar el pago de una reserva requiere permiso específico
  if (estado === 'confirmada') {
    const permitido = await tienePermisoUsuario('pagos.confirmar');

    if (!permitido) {
      await logSystemEvent({
        level: 'warning',
        source: 'reservas',
        event: 'RESERVA_STATUS_UNAUTHORIZED',
        message: 'Intento de confirmar una reserva sin permisos',
        requestId,
        userId,
        metadata: metadataBase(),
      });
      throw new Error(
        'No tenés permisos para confirmar el pago de reservas.'
      );
    }
  }

  try {
  const supabase = createServerComponentClient({ cookies });

  const { data: reservaAntes, error: consultaError } = await supabase
  .from('reserva')
  .select(`
    id_reserva,
    id_cliente,
    id_recurso,
    fecha_reserva,
    hora_inicio,
    hora_fin,
    duracion_minutos,
    costo_reserva,
    precio_total,
    id_turno,
    id_voucher,
    estado_reserva
  `)
  .eq('id_reserva', id)
  .maybeSingle();

if (consultaError) {
  throw new Error(
    `Error al consultar la reserva: ${consultaError.message}`
  );
}

if (!reservaAntes) {
  throw new Error('La reserva no existe.');
}

  estadoAnterior = reservaAntes.estado_reserva;

  // La pantalla puede estar desactualizada: el cliente pudo haber pagado recién.
  if (opciones.liberarSenada && !estaSenada(reservaAntes, await totalAprobado(supabase, id))) {
    throw new Error('La reserva ya no tiene saldo pendiente.');
  }

  // Aprobar una reserva cancelada (pago tardío): solo ADMIN/GERENCIA, con pago
  // aprobado y revalidando que el horario siga libre.
  if (estado === 'confirmada' && estadoAnterior === 'cancelada') {
    if (!(await puedeReasignarReservas())) {
      throw new Error('Solo ADMIN o GERENCIA pueden aprobar una reserva cancelada.');
    }
    const esGratis = reservaAntes.id_voucher != null || Number(reservaAntes.costo_reserva) === 0;
    if (!esGratis && !(await reservaTienePagoAprobado(supabase, id))) {
      throw new Error('La reserva cancelada no tiene un pago aprobado asociado.');
    }
    await verificarDisponibilidadRecurso(
      reservaAntes.fecha_reserva,
      reservaAntes.hora_inicio,
      reservaAntes.hora_fin,
      reservaAntes.id_recurso,
      id
    );
  }

  // Cancelar una reserva con voucher: ADMIN/GERENCIA eligen si el cupo se devuelve (por
  // defecto) o se consume. Lo resuelve la base (cancelar_reserva_voucher).
  const cancelaConVoucher =
    estado === 'cancelada' &&
    reservaAntes.id_voucher != null &&
    estadoAnterior !== 'cancelada';

  if (cancelaConVoucher && (await puedeReasignarReservas())) {
    const { data: cancelacion, error: errorCancelacion } = await supabase.rpc('cancelar_reserva_voucher', {
      p_id_reserva: id,
      p_consumir_cupo: opciones.consumirCupoVoucher === true,
      p_motivo: opciones.motivo ?? null
    });

    if (errorCancelacion || !cancelacion?.success) {
      throw new Error(
        `Error al cancelar la reserva con voucher: ${errorCancelacion?.message || cancelacion?.message || cancelacion?.error_code}`
      );
    }
  } else {
    if (cancelaConVoucher && opciones.consumirCupoVoucher) {
      throw new Error('Solo ADMIN o GERENCIA pueden cancelar consumiendo el cupo del voucher.');
    }

    const { data: filasActualizadas, error } = await supabase
      .from('reserva')
      .update({ estado_reserva: estado })
      .eq('id_reserva', id)
      .select('id_reserva');

    if (error || !filasActualizadas || filasActualizadas.length === 0) {
      throw new Error(
        'Error al cambiar el estado de la reserva - Permisos insuficientes'
      );
    }
  }

  await logSystemEvent({
    level: 'info',
    source: 'reservas',
    event: estado === 'cancelada' ? 'RESERVA_CANCELLED' : 'RESERVA_STATUS_CHANGED',
    message:
      estado === 'cancelada'
        ? 'Reserva cancelada desde el sistema'
        : `Estado de reserva actualizado a ${estado}`,
    requestId,
    userId,
    metadata: {
      ...metadataBase(),
      id_cliente: reservaAntes.id_cliente,
      id_recurso: reservaAntes.id_recurso,
      fecha_reserva: reservaAntes.fecha_reserva,
      hora_inicio: reservaAntes.hora_inicio,
      motivo: opciones.liberarSenada ? 'saldo_impago' : 'accion_manual',
    },
  });

  revalidatePath('/reservas');

  return true;
  } catch (error) {
    await logSystemEvent({
      level: 'error',
      source: 'reservas',
      event: 'RESERVA_STATUS_ERROR',
      message:
        error instanceof Error
          ? error.message
          : 'Error desconocido al cambiar el estado de la reserva',
      requestId,
      userId,
      metadata: metadataBase(),
    });

    throw error;
  }
}

// Obtener clientes activos para el formulario
export async function obtenerClientesActivos() {
  try {
    const supabase = createServerComponentClient({ cookies });
    await verificarConectividad(supabase);

    const { data: clientes, error: clientesError } = await supabase
      .from('cliente')
      .select('*')
      .order('apellido', { ascending: true });
    
    if (clientesError) {
            // Si la tabla no existe, proporcionar un mensaje más específico
      if (clientesError.message.includes('relation') && clientesError.message.includes('does not exist')) {
        throw new Error('La tabla "cliente" no existe en la base de datos. Por favor, crea la estructura de la base de datos.');
      }
      
      throw new Error('Error al cargar los clientes: ' + clientesError.message);
    }
    
    // Filtrar clientes activos si existe el campo estado_cliente
    const clientesActivos = clientes?.filter(cliente => 
      !cliente.estado_cliente || cliente.estado_cliente === 'activo'
    ) || [];
    

    return clientesActivos;
  } catch (error) {
        throw new Error('Error al cargar los clientes activos: ' + (error as Error).message);
  }
}

// Obtener datos para gráfico de reservas por día de la semana
export async function obtenerReservasPorDiaSemana() {
  try {
    const supabase = createServerComponentClient({ cookies });
    
    // Obtener reservas del mes actual para tener datos más relevantes
    const hoy = new Date();
    const inicioMes = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
    const inicioMesStr = obtenerFechaLocal(inicioMes);
    
    const { data: reservas, error } = await supabase
      .from('reserva')
      .select('fecha_reserva')
      .gte('fecha_reserva', inicioMesStr)
      .neq('estado_reserva', 'cancelada');
    
    if (error) {
      throw new Error(`Error al obtener reservas: ${error.message}`);
    }
    
    const dias = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
    const conteo = Array(7).fill(0);
    
    reservas?.forEach(reserva => {
      // Usar la función local para consistencia con el timezone
      const fechaStr = reserva.fecha_reserva + 'T00:00:00';
      const fecha = new Date(fechaStr);
      const diaSemana = fecha.getDay();
      
      // Validar que el día sea válido
      if (diaSemana >= 0 && diaSemana <= 6) {
        conteo[diaSemana]++;
      }
    });
    
    return dias.map((dia, index) => ({ dia, cantidad: conteo[index] }));
  } catch {
        // Retornar datos vacíos pero válidos
    const dias = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
    return dias.map(dia => ({ dia, cantidad: 0 }));
  }
}

// Plazo (minutos) solo para reservas legacy sin fecha_expiracion_pago.
// El plazo real de las reservas nuevas lo fija crear_reserva_recurso en la base.
function minutosPlazoLegacy(): number {
  const valor = Number(process.env.AUTOCANCEL_MINUTOS);
  return Number.isFinite(valor) && valor > 0 ? Math.floor(valor) : 10;
}

// Función para obtener reservas pendientes que exceden el tiempo límite
export async function obtenerReservasPendientesVencidas(tiempoLimiteMinutos = minutosPlazoLegacy()) {
  // Usar Service Role Key para procesos automáticos (no cookies de usuario)
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  
  if (!supabaseUrl || !supabaseKey) {
    return [];
  }
  
  const supabase = createClient(supabaseUrl, supabaseKey);
  
  try {
    // No necesitamos verificar conectividad de usuario para procesos automáticos
    
    // Calcular el timestamp límite solo para reservas legacy sin fecha_expiracion_pago
    const ahora = new Date();
    const tiempoLimite = new Date(ahora.getTime() - tiempoLimiteMinutos * 60 * 1000);
    
    // Se respeta fecha_expiracion_pago (la misma que usa la disponibilidad); created_at es solo respaldo.
    const { data, error } = await supabase
      .from('reserva')
      .select('id_reserva, fecha_reserva, hora_inicio, created_at, estado_reserva')
      .eq('estado_reserva', 'pendiente')
      .or(
        `fecha_expiracion_pago.lt.${ahora.toISOString()},and(fecha_expiracion_pago.is.null,created_at.lt.${tiempoLimite.toISOString()})`
      );
    
    if (error) {
      await logSystemEvent({
        level: 'error',
        source: 'reservas',
        event: 'RESERVA_AUTO_CANCEL_ERROR',
        message: `Error al consultar reservas pendientes vencidas: ${error.message}`,
        metadata: { origen: 'autocancelacion', etapa: 'consulta' },
      });
      return [];
    }
    
    return data || [];
  } catch {
        return [];
  }
}

// Registra un log por cada reserva efectivamente cancelada y arma la respuesta.
async function finalizarAutocancelacion(
  reservasCanceladas: Array<{
    id_reserva: number;
    id_cliente?: number | null;
    id_recurso?: number | null;
    fecha_reserva?: string | null;
    hora_inicio?: string | null;
    created_at?: string | null;
  }>,
  requestId: string
) {
  for (const reserva of reservasCanceladas) {
    await logSystemEvent({
      level: 'info',
      source: 'reservas',
      event: 'RESERVA_AUTO_CANCELLED',
      message: 'Reserva cancelada automáticamente por falta de pago en 10 minutos',
      requestId,
      metadata: {
        id_reserva: reserva.id_reserva,
        id_cliente: reserva.id_cliente,
        id_recurso: reserva.id_recurso,
        fecha_reserva: reserva.fecha_reserva,
        hora_inicio: reserva.hora_inicio,
        origen: 'autocancelacion',
        estado_anterior: 'pendiente',
        estado_nuevo: 'cancelada',
        motivo: 'pago_no_confirmado_5_min',
        created_at: reserva.created_at,
      },
    });
  }

  if (reservasCanceladas.length === 0) {
    return {
      success: true,
      canceladas: 0,
      mensaje: 'No hay reservas pendientes vencidas sin pago aprobado'
    };
  }

  revalidatePath('/reservas');
  revalidatePath('/dashboard');

  return {
    success: true,
    canceladas: reservasCanceladas.length,
    mensaje: `Se cancelaron ${reservasCanceladas.length} reservas pendientes que excedieron el tiempo límite de 10 minutos`,
    reservas: reservasCanceladas
  };
}

// Función para cancelar automáticamente reservas pendientes vencidas
export async function cancelarReservasPendientesVencidas() {
  const requestId = `AUTO-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  // Usar Service Role Key para procesos automáticos (no cookies de usuario)
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  
  if (!supabaseUrl || !supabaseKey) {
    throw new Error('Missing Supabase environment variables');
  }
  
  const supabase = createClient(supabaseUrl, supabaseKey);
  
  try {
    // No necesitamos verificar conectividad de usuario para procesos automáticos
    
    // Camino atómico: una RPC bloquea, revalida pagos y cancela en la base de datos.
    const { data: canceladasRpc, error: rpcError } = await supabase.rpc(
      'cancelar_reservas_pendientes_vencidas',
      { p_minutos_legacy: minutosPlazoLegacy() }
    );

    if (!rpcError) {
      return await finalizarAutocancelacion(canceladasRpc ?? [], requestId);
    }

    // PGRST202: PostgREST indica que la función no existe (migración sin aplicar).
    // 42883 NO se acepta: también lo produce un error interno de la función
    // (operador/función inexistente) y no debe degradar a la ruta no atómica.
    // Eliminar este respaldo cuando la migración esté aplicada en todos los entornos.
    if (rpcError.code !== 'PGRST202') {
      throw new Error('Error al cancelar reservas vencidas');
    }

    // Respaldo (no atómico) hasta aplicar la migración.
    const reservasVencidas = await obtenerReservasPendientesVencidas();
    
    if (reservasVencidas.length === 0) {
      return { 
        success: true,
        canceladas: 0, 
        mensaje: 'No hay reservas pendientes vencidas' 
      };
    }
    
    // Extraer IDs de las reservas vencidas
    const idsVencidos = reservasVencidas.map(r => r.id_reserva);

    // Una reserva con pago aprobado nunca debe autocancelarse, aunque siga
    // "pendiente" (p. ej. n8n registró el pago pero aún no confirmó la reserva).
    const { data: pagosAprobados, error: pagosError } = await supabase
      .from('pago')
      .select('id_reserva')
      .in('id_reserva', idsVencidos)
      .eq('estado_pago', 'aprobado');

    if (pagosError) {
      throw new Error('Error al verificar los pagos de las reservas vencidas');
    }

    const idsPagados = new Set((pagosAprobados ?? []).map(p => p.id_reserva));
    const idsACancelar = idsVencidos.filter(idReserva => !idsPagados.has(idReserva));

    if (idsACancelar.length === 0) {
      return {
        success: true,
        canceladas: 0,
        mensaje: 'No hay reservas pendientes vencidas sin pago aprobado'
      };
    }

    // Actualizar a "cancelada" solo las que siguen "pendiente": evita pisar una
    // confirmación ocurrida entre la consulta anterior y esta actualización.
    // .select() devuelve únicamente las filas realmente modificadas.
    const { data: canceladas, error } = await supabase
      .from('reserva')
      .update({
        estado_reserva: 'cancelada'
      })
      .in('id_reserva', idsACancelar)
      .eq('estado_reserva', 'pendiente')
      .select('id_reserva, id_cliente, id_recurso, fecha_reserva, hora_inicio, created_at');

    if (error) {
      throw new Error('Error al cancelar reservas vencidas');
    }

    return await finalizarAutocancelacion(canceladas ?? [], requestId);

  } catch (error) {
    await logSystemEvent({
      level: 'error',
      source: 'reservas',
      event: 'RESERVA_AUTO_CANCEL_ERROR',
      message: error instanceof Error ? error.message : 'Error desconocido en la autocancelación',
      requestId,
      metadata: { origen: 'autocancelacion', motivo: 'pago_no_confirmado_5_min' },
    });

        return {
      success: false,
      canceladas: 0,
      error: error instanceof Error ? error.message : 'Error desconocido'
    };
  }
}

// Función para verificar el tiempo restante de una reserva pendiente
export async function obtenerTiempoRestanteReserva(idReserva: number) {
  const supabase = createServerComponentClient({ cookies });
  
  try {
    const { data, error } = await supabase
      .from('reserva')
      .select('created_at, estado_reserva')
      .eq('id_reserva', idReserva)
      .eq('estado_reserva', 'pendiente')
      .single();
    
    if (error || !data) {
      return null;
    }
    
    const fechaCreacion = new Date(data.created_at);
    const ahora = new Date();
    const tiempoTranscurridoMs = ahora.getTime() - fechaCreacion.getTime();
    const tiempoLimiteMs = 10 * 60 * 1000; // 10 minutos en milisegundos
    const tiempoRestanteMs = Math.max(0, tiempoLimiteMs - tiempoTranscurridoMs);
    
    const minutosRestantes = Math.floor(tiempoRestanteMs / (60 * 1000));
    const segundosRestantes = Math.floor(tiempoRestanteMs / 1000);
    
    return {
      minutosRestantes,
      segundosRestantes,
      vencida: tiempoRestanteMs === 0,
      porcentajeTranscurrido: Math.min(100, (tiempoTranscurridoMs / tiempoLimiteMs) * 100)
    };
    
  } catch {
        return null;
  }
}

// Recursos activos y disponibles para reservar.
export async function obtenerRecursosDisponibles(): Promise<Recurso[]> {
  try {
    const supabase = createServerComponentClient({ cookies });
    await verificarConectividad(supabase);

    const { data: recursos, error } = await supabase
      .from('recurso')
      .select('*')
      .eq('activo', true)
      .order('nombre', { ascending: true });

    if (error) {
      if (error.message.includes('relation') && error.message.includes('does not exist')) {
        throw new Error('La tabla "recurso" no existe en la base de datos.');
      }
      throw new Error('Error al cargar los recursos: ' + error.message);
    }

    return (recursos || []).filter(recurso => recurso.estado === 'DISPONIBLE');
  } catch (error) {
    throw new Error('Error al cargar los recursos: ' + (error as Error).message);
  }
}

// Recursos que se reservan por hora de inicio + duración (Pádel): excluye las unidades de
// categorías por turno (salones y quinchos). Lo usan el formulario de Pádel y los descuentos,
// que no aplican a salones ni quinchos.
export async function obtenerRecursosPorDuracion(): Promise<Recurso[]> {
  const supabase = createServerComponentClient({ cookies });
  const recursos = await obtenerRecursosDisponibles();

  const { data: categorias } = await supabase
    .from('recurso_categoria')
    .select('id_categoria')
    .eq('modo_reserva', 'TURNO');

  const idsTurno = new Set((categorias ?? []).map(c => c.id_categoria));

  return recursos.filter(r => r.id_categoria == null || !idsTurno.has(r.id_categoria));
}

// Reservas que hoy bloquean el recurso (confirmadas, o pendientes con pago aún vigente).
export async function obtenerReservasPorFechaYRecurso(fecha: string, idRecurso: number) {
  try {
    const supabase = createServerComponentClient({ cookies });

    const { data, error } = await supabase
      .from('reserva')
      .select('hora_inicio, hora_fin, estado_reserva, fecha_expiracion_pago')
      .eq('fecha_reserva', fecha)
      .eq('id_recurso', idRecurso)
      .neq('estado_reserva', 'cancelada');

    if (error) {
      return [];
    }

    const ahora = new Date();
    return (data || []).filter(reserva => reservaBloqueaRecurso(reserva, ahora));
  } catch {
    return [];
  }
}

// Horario de apertura/cierre del recurso para un día de la semana (0=domingo..6=sábado).
// Reemplaza el rango fijo hardcodeado del formulario de reservas por `recurso_horario`.
export async function obtenerHorarioRecurso(idRecurso: number, diaSemana: number) {
  try {
    const supabase = createServerComponentClient({ cookies });

    const { data, error } = await supabase
      .from('recurso_horario')
      .select('hora_apertura, hora_cierre')
      .eq('id_recurso', idRecurso)
      .eq('dia_semana', diaSemana)
      .eq('activo', true)
      .maybeSingle();

    if (error) {
      return null;
    }

    return data;
  } catch {
    return null;
  }
}

// Bloqueos activos de un recurso en una fecha (mantenimiento, feriados, etc.).
// Se comparan igual que las reservas: mismo formato hora_inicio/hora_fin.
export async function obtenerBloqueosActivosRecurso(fecha: string, idRecurso: number) {
  try {
    const supabase = createServerComponentClient({ cookies });

    const { data, error } = await supabase
      .from('recurso_bloqueo')
      .select('hora_inicio, hora_fin')
      .eq('id_recurso', idRecurso)
      .lte('fecha', fecha)
      .gte('fecha_fin', fecha)
      .eq('activo', true);

    if (error) {
      return [];
    }

    return data || [];
  } catch {
    return [];
  }
}

// Precio de una reserva (tarifa vigente a la fecha_reserva + descuento aplicable).
// Toda la lógica vive en la función SQL `calcular_precio_reserva`; acá solo se invoca.
// Si no hay tarifa vigente se lanza un error controlado (no se inventan precios).
export async function calcularPrecioReserva(
  idCliente: number,
  idRecurso: number,
  fechaReserva: string,
  horaInicio: string,
  duracionMinutos: number
): Promise<PrecioReserva> {
  const permitido =
    (await tienePermisoUsuario('reservas.crear')) ||
    (await tienePermisoUsuario('reservas.editar'));

  if (!permitido) {
    throw new Error('No tenés permisos para calcular el precio de una reserva.');
  }

  const supabase = createServerComponentClient({ cookies });
  const { data, error } = await supabase.rpc('calcular_precio_reserva', {
    p_id_cliente: idCliente,
    p_id_recurso: idRecurso,
    p_fecha_reserva: fechaReserva,
    p_hora_inicio: horaInicio,
    p_duracion_minutos: duracionMinutos,
    p_aplicar_descuento: true
  });

  if (error) {
    throw new Error(`Error al calcular el precio: ${error.message}`);
  }

  const resultado = data as (PrecioReserva & { success: boolean; message?: string }) | null;

  if (!resultado?.success) {
    throw new Error(resultado?.message || 'No se pudo calcular el precio de la reserva.');
  }

  return {
    costo_base: Number(resultado.costo_base),
    monto_descuento: Number(resultado.monto_descuento),
    costo_final: Number(resultado.costo_final),
    id_descuento: resultado.id_descuento ?? null,
    descuento_nombre: resultado.descuento_nombre ?? null,
    porcentaje_descuento: Number(resultado.porcentaje_descuento ?? 0),
    tipo_cliente: resultado.tipo_cliente
  };
}

// Traduce errores de los triggers de voucher a mensajes para el usuario.
function mensajeErrorVoucher(mensaje: string): string {
  if (mensaje.includes('VOUCHER_CUPO_AGOTADO')) {
    return 'El voucher de esta reserva no tiene cupo disponible en el mes de la nueva fecha.';
  }
  if (mensaje.includes('No se puede cambiar el cliente de una reserva con voucher')) {
    return 'No se puede cambiar el cliente de una reserva con voucher.';
  }
  return mensaje;
}


// Verifica disponibilidad por recurso mediante solapamiento de intervalos (no
// igualdad de hora_inicio) e ignora reservas PENDIENTE cuyo pago ya venció.
// Consulta también el día anterior y el siguiente: una reserva/bloqueo nocturno
// (que cierra a las 00:00/01:00 del día siguiente) puede ocupar minutos de esas
// fechas vecinas, no solo de `fecha`.
async function verificarDisponibilidadRecurso(
  fecha: string,
  horaInicio: string,
  horaFin: string,
  idRecurso: number,
  idReservaExcluir?: number
) {
  const supabase = createServerComponentClient({ cookies });
  const fechaAnterior = sumarDiasAFecha(fecha, -1);
  const fechaSiguiente = sumarDiasAFecha(fecha, 1);

  let query = supabase
    .from('reserva')
    .select('id_reserva, fecha_reserva, hora_inicio, hora_fin, estado_reserva, fecha_expiracion_pago')
    .eq('id_recurso', idRecurso)
    .gte('fecha_reserva', fechaAnterior)
    .lte('fecha_reserva', fechaSiguiente)
    .neq('estado_reserva', 'cancelada');

  if (idReservaExcluir) {
    query = query.neq('id_reserva', idReservaExcluir);
  }

  const { data: reservasCercanas, error } = await query;

  if (error) {
    throw new Error(`Error al verificar disponibilidad del recurso: ${error.message}`);
  }

  const ahora = new Date();
  const candidato = { fecha, hora_inicio: horaInicio, hora_fin: horaFin };
  const conflictos = (reservasCercanas || [])
    .filter(reserva => reservaBloqueaRecurso(reserva, ahora))
    .filter(reserva => haySolapamientoEntreFechas(candidato, {
      fecha: reserva.fecha_reserva,
      hora_inicio: reserva.hora_inicio,
      hora_fin: reserva.hora_fin
    }));

  if (conflictos.length > 0) {
    const detalle = conflictos
      .map(c => `${c.fecha_reserva} ${c.hora_inicio.substring(0, 5)}-${c.hora_fin.substring(0, 5)}`)
      .join(', ');
    throw new Error(`El recurso ya tiene una reserva que se solapa con ese horario (${detalle}).`);
  }

  const { data: bloqueosCercanos, error: errorBloqueos } = await supabase
    .from('recurso_bloqueo')
    .select('fecha, fecha_fin, hora_inicio, hora_fin')
    .eq('id_recurso', idRecurso)
    .eq('activo', true)
    .lte('fecha', fechaSiguiente)
    .gte('fecha_fin', fechaAnterior);

  if (errorBloqueos) {
    throw new Error(`Error al verificar bloqueos del recurso: ${errorBloqueos.message}`);
  }

  // Cada bloqueo puede abarcar varios días; se expande a una entrada por día dentro
  // de la ventana [fechaAnterior, fechaSiguiente] para comparar contra el candidato.
  const bloqueosExpandidos = (bloqueosCercanos || []).flatMap(b =>
    expandirRangoBloqueo(b, fechaAnterior, fechaSiguiente)
  );

  const bloqueosEnConflicto = bloqueosExpandidos.filter(bloqueo =>
    haySolapamientoEntreFechas(candidato, bloqueo)
  );

  if (bloqueosEnConflicto.length > 0) {
    const detalle = bloqueosEnConflicto
      .map(b => `${b.fecha} ${b.hora_inicio.substring(0, 5)}-${b.hora_fin.substring(0, 5)}`)
      .join(', ');
    throw new Error(`El recurso tiene un bloqueo que se solapa con ese horario (${detalle}).`);
  }

  return true;
}

// Crea una reserva sobre el nuevo modelo (id_recurso + duracion_minutos).
// La verificación de solapamiento/bloqueos y el insert ahora son atómicos dentro
// del RPC `crear_reserva_recurso` (advisory lock transaccional en Postgres).
export async function crearReservaRecurso(datos: NuevaReservaRecursoInput) {
  const requestId = `RES-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

  try {
    const permitido = await tienePermisoUsuario('reservas.crear');

    if (!permitido) {
      await logSystemEvent({
        level: 'warning',
        source: 'reservas',
        event: 'RESERVA_CREATE_UNAUTHORIZED',
        message: 'Intento de creación de reserva sin permisos',
        requestId,
        metadata: {
          id_cliente: datos.id_cliente,
          id_recurso: datos.id_recurso,
          fecha_reserva: datos.fecha_reserva,
          hora_inicio: datos.hora_inicio,
          duracion_minutos: datos.duracion_minutos,
        },
      });

      throw new Error('No tenés permisos para crear reservas.');
    }

    const supabase = createServerComponentClient({ cookies });

    if (!esDuracionValida(datos.duracion_minutos)) {
      throw new Error(
        `Duración no válida: ${datos.duracion_minutos} minutos. Valores permitidos: ${DURACIONES_VALIDAS_MINUTOS.join(' o ')} minutos.`
      );
    }

    if (await recursoSeReservaPorTurno(supabase, datos.id_recurso)) {
      throw new Error('Los salones y quinchos se reservan por turno: usá "Nueva reserva de salón o quincho".');
    }

    const horaFin = calcularHoraFinPorDuracion(
      datos.hora_inicio,
      datos.duracion_minutos
    );

    // El precio (tarifa + descuento) lo calcula la base dentro del RPC.
    const { data, error } = await supabase.rpc('crear_reserva_recurso', {
      p_id_cliente: datos.id_cliente,
      p_id_recurso: datos.id_recurso,
      p_fecha_reserva: datos.fecha_reserva,
      p_hora_inicio: datos.hora_inicio,
      p_hora_fin: horaFin,
      p_duracion_minutos: datos.duracion_minutos
    });

    if (error) {
      throw new Error(`Error al crear la reserva: ${error.message}`);
    }

    const resultado = data as {
      success: boolean;
      id_reserva?: number;
      error_code?:
        | 'DURACION_INVALIDA'
        | 'HORARIO_INVALIDO'
        | 'RECURSO_NO_DISPONIBLE'
        | 'CONFLICTO_RESERVA'
        | 'CONFLICTO_BLOQUEO'
        | 'TARIFA_NO_ENCONTRADA'
        | 'CLIENTE_NO_ENCONTRADO';
      message?: string;
      estado_reserva?: string;
      costo_base?: number;
      monto_descuento?: number;
      costo_reserva?: number;
      id_descuento?: number | null;
    } | null;

    if (!resultado?.success) {
      throw new Error(
        resultado?.message ||
        `No se pudo crear la reserva (${resultado?.error_code || 'ERROR_DESCONOCIDO'}).`
      );
    }

    await logSystemEvent({
      level: 'info',
      source: 'reservas',
      event: 'RESERVA_CREATED',
      message: 'Reserva creada correctamente',
      requestId,
      metadata: {
        id_reserva: resultado.id_reserva,
        id_cliente: datos.id_cliente,
        id_recurso: datos.id_recurso,
        fecha_reserva: datos.fecha_reserva,
        hora_inicio: datos.hora_inicio,
        hora_fin: horaFin,
        duracion_minutos: datos.duracion_minutos,
        estado_reserva: resultado.estado_reserva,
        costo_base: resultado.costo_base,
        monto_descuento: resultado.monto_descuento,
        id_descuento: resultado.id_descuento ?? null,
        costo_reserva: resultado.costo_reserva,
      },
    });

    revalidatePath('/reservas');

    return resultado.id_reserva as number;

  } catch (error) {

    await logSystemEvent({
      level: 'error',
      source: 'reservas',
      event: 'RESERVA_CREATE_ERROR',
      message: error instanceof Error
        ? error.message
        : 'Error desconocido al crear la reserva',
      requestId,
      metadata: {
        id_cliente: datos.id_cliente,
        id_recurso: datos.id_recurso,
        fecha_reserva: datos.fecha_reserva,
        hora_inicio: datos.hora_inicio,
        duracion_minutos: datos.duracion_minutos,
      },
    });

    throw error;
  }
}

// Actualiza una reserva del nuevo modelo, recalculando hora_fin y costo.
export async function actualizarReservaRecurso(
  id: number,
  datos: NuevaReservaRecursoInput
) {
  const requestId = `RES-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const permitido = await tienePermisoUsuario('reservas.editar');

  if (!permitido) {
    throw new Error('No tenés permisos para editar reservas.');
  }

  const userId = (await obtenerPerfil())?.id ?? null;

  try {
  const supabase = createServerComponentClient({ cookies });

  if (!esDuracionValida(datos.duracion_minutos)) {
    throw new Error(`Duración no válida: ${datos.duracion_minutos} minutos. Valores permitidos: ${DURACIONES_VALIDAS_MINUTOS.join(' o ')} minutos.`);
  }

  const horaFin = calcularHoraFinPorDuracion(datos.hora_inicio, datos.duracion_minutos);

  const { data: reservaActual, error: errorActual } = await supabase
    .from('reserva')
    .select('estado_reserva, id_voucher, costo_reserva, id_turno')
    .eq('id_reserva', id)
    .maybeSingle();

  if (errorActual || !reservaActual) {
    throw new Error('La reserva no existe.');
  }

  // Salones y quinchos se reservan por turno: este flujo recalcularía horario (90/120 min)
  // y precio con reglas de Pádel. Para cambiarlas hay que cancelar y crear una nueva.
  if (reservaActual.id_turno != null || await recursoSeReservaPorTurno(supabase, datos.id_recurso)) {
    throw new Error('Las reservas de salones y quinchos no se editan: cancelá la reserva y creá una nueva.');
  }

  const tieneVoucher = reservaActual.id_voucher != null;
  // Las reservas gratis (voucher o 100% de descuento) no generan pago: no se les exige uno aprobado.
  const esGratis = tieneVoucher || Number(reservaActual.costo_reserva) === 0;

  // Confirmadas/canceladas solo se reasignan (ADMIN/GERENCIA) si tienen pago aprobado
  // (o son gratis); se conserva el costo ya abonado.
  const esReasignacion = ['confirmada', 'cancelada'].includes(reservaActual.estado_reserva);

  if (esReasignacion) {
    if (!(await puedeReasignarReservas())) {
      throw new Error('Solo ADMIN o GERENCIA pueden editar reservas confirmadas o canceladas.');
    }
    if (!esGratis && !(await reservaTienePagoAprobado(supabase, id))) {
      throw new Error('Solo se pueden editar reservas confirmadas o canceladas con un pago aprobado asociado.');
    }
  }

  await verificarDisponibilidadRecurso(datos.fecha_reserva, datos.hora_inicio, horaFin, datos.id_recurso, id);

  // En pendientes sin voucher se valida antes que exista tarifa para el nuevo horario;
  // el recálculo definitivo lo hace la base (recalcular_precio_reserva) tras guardar.
  const recalculaPrecio = !esReasignacion && !tieneVoucher;
  if (recalculaPrecio) {
    await calcularPrecioReserva(
      datos.id_cliente,
      datos.id_recurso,
      datos.fecha_reserva,
      datos.hora_inicio,
      datos.duracion_minutos
    );
  }

  // Reasignar una reserva cancelada con pago aprobado (o gratis) la confirma de una: ya
  // está paga/cubierta y el nuevo horario quedó validado como libre arriba.
  const estadoNuevo = esReasignacion ? 'confirmada' : undefined;

  const { error } = await supabase
    .from('reserva')
    .update({
      id_cliente: datos.id_cliente,
      id_recurso: datos.id_recurso,
      fecha_reserva: datos.fecha_reserva,
      hora_inicio: datos.hora_inicio,
      hora_fin: horaFin,
      duracion_minutos: datos.duracion_minutos,
      ...(estadoNuevo ? { estado_reserva: estadoNuevo } : {})
    })
    .eq('id_reserva', id);

  if (error) {
    throw new Error(`Error al actualizar la reserva: ${mensajeErrorVoucher(error.message)}`);
  }

  let costoReserva: number | null = esReasignacion || tieneVoucher ? Number(reservaActual.costo_reserva) : null;

  if (recalculaPrecio) {
    const { data: recalculo, error: errorRecalculo } = await supabase.rpc('recalcular_precio_reserva', {
      p_id_reserva: id
    });

    if (errorRecalculo || !recalculo?.success) {
      throw new Error(
        `La reserva se actualizó pero no se pudo recalcular el precio: ${errorRecalculo?.message || recalculo?.message || recalculo?.error_code}`
      );
    }

    costoReserva = Number(recalculo.costo_final);
  }

  await logSystemEvent({
    level: 'info',
    source: 'reservas',
    event: estadoNuevo ? 'RESERVA_REASIGNADA' : 'RESERVA_UPDATED',
    message: estadoNuevo
      ? `Reserva reasignada y confirmada (estado anterior: ${reservaActual.estado_reserva})`
      : 'Reserva actualizada correctamente',
    requestId,
    userId,
    metadata: {
      id_reserva: id,
      origen: 'web',
      id_cliente: datos.id_cliente,
      id_recurso: datos.id_recurso,
      fecha_reserva: datos.fecha_reserva,
      hora_inicio: datos.hora_inicio,
      hora_fin: horaFin,
      duracion_minutos: datos.duracion_minutos,
      costo_reserva: costoReserva,
      estado_anterior: reservaActual.estado_reserva,
      estado_nuevo: estadoNuevo ?? reservaActual.estado_reserva,
    },
  });

  revalidatePath('/reservas');
  return true;
  } catch (error) {
    await logSystemEvent({
      level: 'error',
      source: 'reservas',
      event: 'RESERVA_UPDATE_ERROR',
      message: error instanceof Error ? error.message : 'Error desconocido al actualizar la reserva',
      requestId,
      userId,
      metadata: {
        id_reserva: id,
        origen: 'web',
        id_recurso: datos.id_recurso,
        fecha_reserva: datos.fecha_reserva,
        hora_inicio: datos.hora_inicio,
        duracion_minutos: datos.duracion_minutos,
      },
    });

    throw error;
  }
}

// ============================================================================
// DASHBOARD (modelo recurso).
// ============================================================================

// Elimina una reserva del nuevo modelo basado en `recurso`.
export async function eliminarReservaRecurso(id: number) {
  const requestId = `RES-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const permitido = await tienePermisoUsuario('reservas.eliminar');

  if (!permitido) {
    throw new Error('No tenés permisos para eliminar reservas.');
  }

  const userId = (await obtenerPerfil())?.id ?? null;

  try {
  const supabase = createServerComponentClient({ cookies });

  const { data: reserva, error: errorConsulta } = await supabase
    .from('reserva')
    .select('id_reserva, id_recurso, estado_reserva')
    .eq('id_reserva', id)
    .maybeSingle();

  if (errorConsulta) {
    throw new Error(
      `Error al buscar la reserva antes de eliminarla: ${errorConsulta.message}`
    );
  }

  if (!reserva) {
    throw new Error('La reserva no existe.');
  }

  const { error } = await supabase
    .from('reserva')
    .delete()
    .eq('id_reserva', id)
    .eq('id_recurso', reserva.id_recurso);

  if (error) {
    throw new Error(`Error al eliminar la reserva: ${error.message}`);
  }

  await logSystemEvent({
    level: 'info',
    source: 'reservas',
    event: 'RESERVA_DELETED',
    message: 'Reserva eliminada correctamente',
    requestId,
    userId,
    metadata: {
      id_reserva: id,
      id_recurso: reserva.id_recurso,
      origen: 'web',
      estado_anterior: reserva.estado_reserva,
    },
  });

  revalidatePath('/reservas');

  return true;
  } catch (error) {
    await logSystemEvent({
      level: 'error',
      source: 'reservas',
      event: 'RESERVA_DELETE_ERROR',
      message: error instanceof Error ? error.message : 'Error desconocido al eliminar la reserva',
      requestId,
      userId,
      metadata: { id_reserva: id, origen: 'web' },
    });

    throw error;
  }
}

export async function obtenerPermisosReservas() {
  const puedeEliminar = await tienePermisoUsuario('reservas.eliminar');
  const puedeCancelar = await tienePermisoUsuario('reservas.cancelar');
  const puedeReasignar = await puedeReasignarReservas();
  const puedeCobrarSaldo = await tienePermisoUsuario('pagos.confirmar');

  return {
    puedeEliminar,
    puedeCancelar,
    puedeReasignar,
    puedeCobrarSaldo,
  };
}

// Genera slots de 30 min entre apertura y cierre. El cierre se ancla a la apertura (no a la
// medianoche) para soportar horarios que cruzan el día ("00:00"/"01:00" del día siguiente);
// el minuto se devuelve módulo 24h para no mostrar horas inválidas como "24:30".
function generarSlotsDeMediaHora(horaApertura: string, horaCierre: string): string[] {
  const slots: string[] = [];
  const aperturaMin = horaAMinutos(horaApertura);
  const cierreMin = puntoRelativoA(horaApertura, horaCierre);

  for (let minuto = aperturaMin; minuto + 30 <= cierreMin; minuto += 30) {
    const minutoDelDia = minuto % (24 * 60);
    const hh = Math.floor(minutoDelDia / 60).toString().padStart(2, '0');
    const mm = (minutoDelDia % 60).toString().padStart(2, '0');
    slots.push(`${hh}:${mm}`);
  }

  return slots;
}

// KPIs del dashboard usando `recurso` para disponibilidad.
export async function obtenerEstadisticasDashboardRecursos() {
  try {
    const supabase = createServerComponentClient({ cookies });

    const ahoraUTC = new Date();
    const hoy = new Date(ahoraUTC.toLocaleString('en-US', { timeZone: 'America/Argentina/Buenos_Aires' }));
    const fechaHoy = obtenerFechaLocal(hoy);

    const inicioDelMes = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
    const finDelMes = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0);
    const inicioMesStr = obtenerFechaLocal(inicioDelMes);
    const finMesStr = obtenerFechaLocal(finDelMes);

    const { data: reservasConfirmadas } = await supabase
      .from('reserva')
      .select('id_reserva')
      .eq('estado_reserva', 'confirmada')
      .eq('fecha_reserva', fechaHoy);

    const { data: reservasPendientes } = await supabase
      .from('reserva')
      .select('id_reserva')
      .eq('estado_reserva', 'pendiente')
      .eq('fecha_reserva', fechaHoy);

    const { data: pagosHoy } = await supabase
      .from('pago')
      .select('monto, fecha_pago')
      .eq('estado_pago', 'aprobado');

    const ingresosDiarios = (pagosHoy || []).filter(pago => {
      if (!pago.fecha_pago) return false;
      try {
        const fecha = new Date(pago.fecha_pago);
        if (isNaN(fecha.getTime())) return false;
        const fechaPagoBuenosAires = new Intl.DateTimeFormat('sv-SE', {
          timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit'
        }).format(fecha);
        return fechaPagoBuenosAires === fechaHoy;
      } catch {
        return false;
      }
    }).reduce((total, pago) => total + (pago.monto || 0), 0);

    const { data: reservasMensuales } = await supabase
      .from('reserva')
      .select('fecha_reserva')
      .gte('fecha_reserva', inicioMesStr)
      .lte('fecha_reserva', finMesStr)
      .neq('estado_reserva', 'cancelada');

    const { data: pagosMensuales } = await supabase
      .from('pago')
      .select('monto, fecha_pago')
      .eq('estado_pago', 'aprobado');

    const ingresosMensuales = (pagosMensuales || []).filter(pago => {
      if (!pago.fecha_pago) return false;
      try {
        const fecha = new Date(pago.fecha_pago);
        if (isNaN(fecha.getTime())) return false;
        const fechaPagoBuenosAires = new Intl.DateTimeFormat('sv-SE', {
          timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit'
        }).format(fecha);
        return fechaPagoBuenosAires >= inicioMesStr && fechaPagoBuenosAires <= finMesStr;
      } catch {
        return false;
      }
    }).reduce((total, pago) => total + (pago.monto || 0), 0);

    const { data: recursos } = await supabase
      .from('recurso')
      .select('id_recurso, estado')
      .eq('activo', true);

    const recursosDisponibles = (recursos || []).filter(r => r.estado === 'DISPONIBLE').length;

    const { data: clientesActivos } = await supabase
      .from('reserva')
      .select('id_cliente')
      .gte('fecha_reserva', inicioMesStr)
      .lte('fecha_reserva', finMesStr)
      .neq('estado_reserva', 'cancelada');

    const clientesUnicos = new Set((clientesActivos || []).map(r => r.id_cliente)).size;

    return {
      reservasConfirmadas: reservasConfirmadas?.length || 0,
      reservasPendientes: reservasPendientes?.length || 0,
      ingresosDiarios,
      ingresosMensuales,
      recursosDisponibles,
      totalRecursos: recursos?.length || 0,
      clientesActivos: clientesUnicos,
      totalReservasMensuales: reservasMensuales?.length || 0
    };
  } catch {
    return {
      reservasConfirmadas: 0,
      reservasPendientes: 0,
      ingresosDiarios: 0,
      ingresosMensuales: 0,
      recursosDisponibles: 0,
      totalRecursos: 0,
      clientesActivos: 0,
      totalReservasMensuales: 0
    };
  }
}

// Estado de cada turno del catálogo para una unidad en una fecha, usando la misma función SQL
// que valida las reservas (turno_unidad_conflicto): reserva diaria, solapamiento y bloqueos.
async function calcularEstadoTurnosUnidad(
  supabase: ReturnType<typeof createServerComponentClient>,
  idRecurso: number,
  fecha: string,
  turnos: TurnoCatalogo[],
  ahoraBA: Date
): Promise<TurnoEstadoDashboard[]> {
  const minutosAhora = ahoraBA.getHours() * 60 + ahoraBA.getMinutes();
  const hoy = obtenerFechaLocal(ahoraBA);

  // Turno(s) con reserva vigente ese día: solo ellos se muestran como OCUPADO.
  const { data: reservasDia } = await supabase
    .from('reserva')
    .select('id_turno, estado_reserva, fecha_expiracion_pago')
    .eq('id_recurso', idRecurso)
    .eq('fecha_reserva', fecha)
    .neq('estado_reserva', 'cancelada');
  const turnosReservados = new Set(
    (reservasDia ?? [])
      .filter(r => reservaBloqueaRecurso(r, new Date()))
      .map(r => r.id_turno)
  );

  return Promise.all(
    turnos.map(async (t): Promise<TurnoEstadoDashboard> => {
      const base = {
        id_turno: t.id_turno,
        nombre: t.nombre,
        hora_inicio: t.hora_inicio,
        hora_fin: t.hora_fin,
        fin_dia_siguiente: t.fin_dia_siguiente,
      };

      const inicioMin = horaAMinutos(t.hora_inicio);
      const yaComenzo = fecha < hoy || (fecha === hoy && inicioMin <= minutosAhora);

      const inicio = `${fecha}T${t.hora_inicio}:00`;
      const [y, m, d] = fecha.split('-').map(Number);
      const finFecha = new Date(Date.UTC(y, m - 1, d + (t.fin_dia_siguiente ? 1 : 0)));
      const fin = `${finFecha.toISOString().slice(0, 10)}T${t.hora_fin}:00`;

      const { data: conflicto, error } = await supabase.rpc('turno_unidad_conflicto', {
        p_id_recurso: idRecurso,
        p_fecha: fecha,
        p_inicio: inicio,
        p_fin: fin,
      });

      if (!error && conflicto) {
        // La unidad ya tiene una reserva ese día, pero en otro turno: este turno no
        // se puede reservar, aunque no es el que está ocupado.
        if (conflicto === 'RESERVA_DIARIA' && !turnosReservados.has(t.id_turno)) {
          return { ...base, estado: 'NO_DISPONIBLE', motivo: String(conflicto) };
        }
        return { ...base, estado: 'OCUPADO', motivo: String(conflicto) };
      }

      return { ...base, estado: yaComenzo ? 'PASADO' : 'DISPONIBLE', motivo: null };
    })
  );
}

// Ids de recursos pertenecientes a categorías que se reservan por turno.
async function obtenerIdsRecursosPorTurno(
  supabase: ReturnType<typeof createServerComponentClient>,
  recursos: { id_recurso: number; id_categoria?: number | null }[]
): Promise<Set<number>> {
  const { data: categorias } = await supabase
    .from('recurso_categoria')
    .select('id_categoria')
    .eq('modo_reserva', 'TURNO');
  const idsCategoria = new Set((categorias ?? []).map(c => c.id_categoria));
  return new Set(
    recursos.filter(r => r.id_categoria != null && idsCategoria.has(r.id_categoria)).map(r => r.id_recurso)
  );
}

// Estado/disponibilidad de hoy para todos los recursos activos, usando
// recurso_horario (apertura/cierre del día) y recurso_bloqueo, en slots de 30 min.
export async function obtenerDisponibilidadRecursosHoy() {
  try {
    const supabase = createServerComponentClient({ cookies });

    const ahoraUTC = new Date();
    const ahoraBuenosAires = new Date(ahoraUTC.toLocaleString('en-US', { timeZone: 'America/Argentina/Buenos_Aires' }));
    const hoy = obtenerFechaLocal(ahoraBuenosAires);
    const diaSemana = ahoraBuenosAires.getDay();
    const minutoActual = ahoraBuenosAires.getHours() * 60 + ahoraBuenosAires.getMinutes();

    const { data: recursos, error: errorRecursos } = await supabase
      .from('recurso')
      .select('*')
      .eq('activo', true)
      .order('id_recurso');

    if (errorRecursos) {
      throw new Error(`Error al obtener recursos: ${errorRecursos.message}`);
    }

    const idsRecurso = (recursos || []).map(r => r.id_recurso);

    if (idsRecurso.length === 0) {
      return [];
    }

    const [{ data: horarios }, { data: reservasHoy }, { data: bloqueosHoy }] = await Promise.all([
      supabase.from('recurso_horario').select('id_recurso, hora_apertura, hora_cierre').in('id_recurso', idsRecurso).eq('dia_semana', diaSemana).eq('activo', true),
      supabase.from('reserva').select('id_recurso, hora_inicio, hora_fin, estado_reserva, fecha_expiracion_pago').in('id_recurso', idsRecurso).eq('fecha_reserva', hoy).neq('estado_reserva', 'cancelada'),
      supabase.from('recurso_bloqueo').select('id_recurso, hora_inicio, hora_fin').in('id_recurso', idsRecurso).lte('fecha', hoy).gte('fecha_fin', hoy).eq('activo', true)
    ]);

    const ahora = new Date();

    // Salones y quinchos: se muestran los turnos del catálogo en lugar de franjas de 30 min.
    const idsPorTurno = await obtenerIdsRecursosPorTurno(supabase, recursos || []);
    const turnosCatalogo = idsPorTurno.size > 0 ? await obtenerTurnosCatalogo() : [];
    const turnosPorRecurso = new Map<number, TurnoEstadoDashboard[]>();
    await Promise.all(
      Array.from(idsPorTurno).map(async id => {
        const rec = (recursos || []).find(r => r.id_recurso === id);
        if (!rec || rec.estado !== 'DISPONIBLE') return;
        turnosPorRecurso.set(id, await calcularEstadoTurnosUnidad(supabase, id, hoy, turnosCatalogo, ahoraBuenosAires));
      })
    );

    return (recursos || []).map(recurso => {
      const horario = (horarios || []).find(h => h.id_recurso === recurso.id_recurso);
      const enMantenimiento = recurso.estado !== 'DISPONIBLE';

      if (idsPorTurno.has(recurso.id_recurso)) {
        const turnos = turnosPorRecurso.get(recurso.id_recurso) ?? [];
        return {
          id_recurso: recurso.id_recurso,
          nombre: recurso.nombre,
          tipo_recurso: recurso.tipo_recurso,
          deporte: recurso.deporte,
          capacidad: recurso.capacidad,
          estado: recurso.estado,
          activo: recurso.activo,
          enMantenimiento,
          horaApertura: null,
          horaCierre: null,
          horariosOcupados: turnos.filter(t => t.estado === 'OCUPADO').map(t => t.nombre),
          horariosDisponibles: turnos.filter(t => t.estado === 'DISPONIBLE').map(t => t.nombre),
          horariosPasados: turnos.filter(t => t.estado === 'PASADO').map(t => t.nombre),
          totalHorariosHoy: turnos.length,
          porTurno: true,
          turnos,
        };
      }

      const base = {
        id_recurso: recurso.id_recurso,
        nombre: recurso.nombre,
        tipo_recurso: recurso.tipo_recurso,
        deporte: recurso.deporte,
        capacidad: recurso.capacidad,
        estado: recurso.estado,
        activo: recurso.activo,
        enMantenimiento
      };

      if (!horario) {
        return {
          ...base,
          horaApertura: null,
          horaCierre: null,
          horariosOcupados: [],
          horariosDisponibles: [],
          horariosPasados: [],
          totalHorariosHoy: 0
        };
      }

      const reservasRecurso = (reservasHoy || [])
        .filter(r => r.id_recurso === recurso.id_recurso)
        .filter(r => reservaBloqueaRecurso(r, ahora));

      const bloqueosRecurso = (bloqueosHoy || []).filter(b => b.id_recurso === recurso.id_recurso);

      const slots = generarSlotsDeMediaHora(horario.hora_apertura, horario.hora_cierre);
      const disponibles: string[] = [];
      const pasados: string[] = [];
      const rangosOcupados = new Set<string>();

      slots.forEach(slot => {
        if (enMantenimiento) return;

        const finSlot = calcularHoraFinPorDuracion(slot, 30);
        const reservaOcupante = reservasRecurso.find(r => haySolapamientoDeHorarios(slot, finSlot, r.hora_inicio, r.hora_fin, horario.hora_apertura));
        const bloqueoOcupante = bloqueosRecurso.find(b => haySolapamientoDeHorarios(slot, finSlot, b.hora_inicio, b.hora_fin, horario.hora_apertura));

        if (reservaOcupante) {
          rangosOcupados.add(`${reservaOcupante.hora_inicio.substring(0, 5)}-${reservaOcupante.hora_fin.substring(0, 5)}`);
        } else if (bloqueoOcupante) {
          rangosOcupados.add(`${bloqueoOcupante.hora_inicio.substring(0, 5)}-${bloqueoOcupante.hora_fin.substring(0, 5)}`);
        } else if (puntoRelativoA(horario.hora_apertura, slot) <= minutoActual) {
          pasados.push(slot);
        } else {
          disponibles.push(slot);
        }
      });

      return {
        ...base,
        horaApertura: horario.hora_apertura,
        horaCierre: horario.hora_cierre,
        horariosOcupados: Array.from(rangosOcupados),
        horariosDisponibles: disponibles,
        horariosPasados: pasados,
        totalHorariosHoy: slots.length
      };
    });
  } catch {
    return [];
  }
}

// Disponibilidad de un recurso para los próximos 7 días (modal del dashboard),
// resuelta en una sola server action para no hacer 7 consultas desde el cliente.
export async function obtenerDisponibilidadSemanalRecurso(idRecurso: number) {
  try {
    const supabase = createServerComponentClient({ cookies });

    const ahoraUTC = new Date();
    const ahoraBuenosAires = new Date(ahoraUTC.toLocaleString('en-US', { timeZone: 'America/Argentina/Buenos_Aires' }));

    const fechas: string[] = [];
    for (let i = 0; i < 7; i++) {
      const fecha = new Date(ahoraBuenosAires);
      fecha.setDate(ahoraBuenosAires.getDate() + i);
      fechas.push(obtenerFechaLocal(fecha));
    }

    const [{ data: horarios }, { data: reservas }, { data: bloqueos }] = await Promise.all([
      supabase.from('recurso_horario').select('dia_semana, hora_apertura, hora_cierre').eq('id_recurso', idRecurso).eq('activo', true),
      supabase.from('reserva').select('fecha_reserva, hora_inicio, hora_fin, estado_reserva, fecha_expiracion_pago').eq('id_recurso', idRecurso).gte('fecha_reserva', fechas[0]).lte('fecha_reserva', fechas[6]).neq('estado_reserva', 'cancelada'),
      supabase.from('recurso_bloqueo').select('fecha, fecha_fin, hora_inicio, hora_fin').eq('id_recurso', idRecurso).eq('activo', true).lte('fecha', fechas[6]).gte('fecha_fin', fechas[0])
    ]);

    const ahora = new Date();

    // Salones y quinchos: cada día muestra el estado de los turnos del catálogo.
    const { data: recursoInfo } = await supabase
      .from('recurso')
      .select('id_recurso, id_categoria')
      .eq('id_recurso', idRecurso)
      .maybeSingle();
    const esPorTurno = recursoInfo
      ? (await obtenerIdsRecursosPorTurno(supabase, [recursoInfo])).has(idRecurso)
      : false;

    if (esPorTurno) {
      const turnosCatalogo = await obtenerTurnosCatalogo();
      return Promise.all(
        fechas.map(async fecha => ({
          fecha,
          horaApertura: null,
          horaCierre: null,
          horariosDisponibles: [],
          horariosOcupados: [],
          turnos: await calcularEstadoTurnosUnidad(supabase, idRecurso, fecha, turnosCatalogo, ahoraBuenosAires),
        }))
      );
    }

    // Expande cada bloqueo (que puede abarcar varios días) a una entrada por día
    // dentro de la semana consultada, para poder filtrar por `fecha === día` abajo.
    const bloqueosExpandidos = (bloqueos || []).flatMap(b =>
      expandirRangoBloqueo(b, fechas[0], fechas[6])
    );

    return fechas.map(fecha => {
      const [year, month, day] = fecha.split('-').map(Number);
      const diaSemana = new Date(year, month - 1, day).getDay();
      const horario = (horarios || []).find(h => h.dia_semana === diaSemana);

      if (!horario) {
        return { fecha, horaApertura: null, horaCierre: null, horariosDisponibles: [], horariosOcupados: [] };
      }

      const reservasDelDia = (reservas || [])
        .filter(r => r.fecha_reserva === fecha)
        .filter(r => reservaBloqueaRecurso(r, ahora));
      const bloqueosDelDia = bloqueosExpandidos.filter(b => b.fecha === fecha);

      const slots = generarSlotsDeMediaHora(horario.hora_apertura, horario.hora_cierre);
      const disponibles: string[] = [];
      const ocupados: string[] = [];

      slots.forEach(slot => {
        const finSlot = calcularHoraFinPorDuracion(slot, 30);
        const ocupado =
          reservasDelDia.some(r => haySolapamientoDeHorarios(slot, finSlot, r.hora_inicio, r.hora_fin, horario.hora_apertura)) ||
          bloqueosDelDia.some(b => haySolapamientoDeHorarios(slot, finSlot, b.hora_inicio, b.hora_fin, horario.hora_apertura));

        if (ocupado) {
          ocupados.push(slot);
        } else {
          disponibles.push(slot);
        }
      });

      return {
        fecha,
        horaApertura: horario.hora_apertura,
        horaCierre: horario.hora_cierre,
        horariosDisponibles: disponibles,
        horariosOcupados: ocupados
      };
    });
  } catch {
    return [];
  }
}

// Reservas por horario en buckets de 30 min (en vez de forzar todo a :00),
// agnóstico del recurso ya que solo agrupa por reserva.hora_inicio.
export async function obtenerReservasPorHorarioRecurso() {
  try {
    const supabase = createServerComponentClient({ cookies });
    const { data: reservas } = await supabase
      .from('reserva')
      .select('hora_inicio')
      .neq('estado_reserva', 'cancelada');

    const horarios: { [key: string]: number } = {};

    (reservas || []).forEach(reserva => {
      const minutos = horaAMinutos(reserva.hora_inicio.substring(0, 5));
      const minutosRedondeados = Math.floor(minutos / 30) * 30;
      const hh = Math.floor(minutosRedondeados / 60).toString().padStart(2, '0');
      const mm = (minutosRedondeados % 60).toString().padStart(2, '0');
      horarios[`${hh}:${mm}`] = (horarios[`${hh}:${mm}`] || 0) + 1;
    });

    return Object.entries(horarios)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([hora, cantidad]) => ({ hora, cantidad }));
  } catch {
    return [];
  }
}

// ============================================================================
// Reservas por turno: Salón Grande, Salón Chico y Quinchos.
// Toda la lógica (acceso de socios, exclusividad diaria, asignación de quincho,
// importes y adicionales) vive en las funciones SQL calcular_precio_turno,
// consultar_disponibilidad_turnos y crear_reserva_turno. Estas acciones solo
// validan la sesión/permisos y delegan.
// ============================================================================

// Categorías activas que se reservan por turno (para el formulario de reservas).
export async function obtenerCategoriasTurno(): Promise<CategoriaTurno[]> {
  const supabase = createServerComponentClient({ cookies });
  await verificarConectividad(supabase);

  const { data, error } = await supabase
    .from('recurso_categoria')
    .select('codigo, nombre, capacidad, acceso, asignacion_automatica, monto_sena')
    .eq('activo', true)
    .eq('modo_reserva', 'TURNO')
    .order('id_categoria', { ascending: true });

  if (error) {
    throw new Error(`Error al cargar las categorías: ${error.message}`);
  }

  return (data || []) as CategoriaTurno[];
}

// Catálogo compartido de turnos (activos).
export async function obtenerTurnosCatalogo(): Promise<TurnoCatalogo[]> {
  const supabase = createServerComponentClient({ cookies });
  await verificarConectividad(supabase);

  const { data, error } = await supabase
    .from('turno_catalogo')
    .select('id_turno, codigo, nombre, hora_inicio, hora_fin, fin_dia_siguiente')
    .eq('activo', true)
    .order('orden', { ascending: true })
    .order('id_turno', { ascending: true });

  if (error) {
    throw new Error(`Error al cargar los turnos: ${error.message}`);
  }

  return (data || []).map(turno => ({
    ...turno,
    hora_inicio: String(turno.hora_inicio).slice(0, 5),
    hora_fin: String(turno.hora_fin).slice(0, 5),
  }));
}

// Convierte una excepción de negocio en un resultado legible por el cliente.
async function capturarResultadoTurno<T>(fn: () => Promise<T>): Promise<ResultadoTurno<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Ocurrió un error inesperado.' };
  }
}

// Disponibilidad por turno de una categoría (solo lectura).
export async function obtenerDisponibilidadTurnos(
  categoria: string,
  fecha: string,
  idCliente?: number | null
): Promise<ResultadoTurno<DisponibilidadTurnos>> {
  return capturarResultadoTurno(() => consultarDisponibilidadTurnosInterna(categoria, fecha, idCliente));
}

async function consultarDisponibilidadTurnosInterna(
  categoria: string,
  fecha: string,
  idCliente?: number | null
): Promise<DisponibilidadTurnos> {
  const supabase = createServerComponentClient({ cookies });
  await verificarConectividad(supabase);

  const { data, error } = await supabase.rpc('consultar_disponibilidad_turnos', {
    p_categoria: categoria,
    p_fecha: fecha,
    p_id_cliente: idCliente ?? null,
  });

  if (error) {
    throw new Error(`Error al consultar la disponibilidad: ${error.message}`);
  }

  const resultado = data as ({ success: boolean; message?: string } & Partial<DisponibilidadTurnos>) | null;

  if (!resultado?.success) {
    throw new Error(resultado?.message || 'No se pudo consultar la disponibilidad.');
  }

  return resultado as DisponibilidadTurnos;
}

// Importe exacto (tarifa + adicionales) calculado por la base.
export async function calcularPrecioTurno(
  idCliente: number,
  categoria: string,
  fecha: string,
  adicionales: AdicionalSolicitado[] = []
): Promise<ResultadoTurno<PrecioTurno>> {
  return capturarResultadoTurno(() => calcularPrecioTurnoInterno(idCliente, categoria, fecha, adicionales));
}

async function calcularPrecioTurnoInterno(
  idCliente: number,
  categoria: string,
  fecha: string,
  adicionales: AdicionalSolicitado[]
): Promise<PrecioTurno> {
  const supabase = createServerComponentClient({ cookies });
  await verificarConectividad(supabase);

  const { data, error } = await supabase.rpc('calcular_precio_turno', {
    p_id_cliente: idCliente,
    p_categoria: categoria,
    p_fecha: fecha,
    p_adicionales: adicionales,
  });

  if (error) {
    throw new Error(`Error al calcular el precio: ${error.message}`);
  }

  const resultado = data as ({ success: boolean; message?: string } & Partial<PrecioTurno>) | null;

  if (!resultado?.success) {
    throw new Error(resultado?.message || 'No se pudo calcular el precio.');
  }

  return resultado as PrecioTurno;
}

// Crea una reserva por turno de forma atómica. Para quinchos la unidad la asigna la
// base (no enviar id_recurso salvo asignación manual de administración).
export async function crearReservaTurno(datos: NuevaReservaTurnoInput): Promise<ResultadoTurno<ReservaTurnoCreada>> {
  return capturarResultadoTurno(() => crearReservaTurnoInterna(datos));
}

async function crearReservaTurnoInterna(datos: NuevaReservaTurnoInput): Promise<ReservaTurnoCreada> {
  const requestId = `RES-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const metadata = {
    id_cliente: datos.id_cliente,
    categoria: datos.categoria,
    fecha_reserva: datos.fecha_reserva,
    id_turno: datos.id_turno,
    adicionales: datos.adicionales ?? [],
  };

  try {
    const permitido = await tienePermisoUsuario('reservas.crear');

    if (!permitido) {
      await logSystemEvent({
        level: 'warning',
        source: 'reservas',
        event: 'RESERVA_CREATE_UNAUTHORIZED',
        message: 'Intento de creación de reserva por turno sin permisos',
        requestId,
        metadata,
      });

      throw new Error('No tenés permisos para crear reservas.');
    }

    const supabase = createServerComponentClient({ cookies });
    await verificarConectividad(supabase);

    const { data, error } = await supabase.rpc('crear_reserva_turno', {
      p_id_cliente: datos.id_cliente,
      p_categoria: datos.categoria,
      p_fecha: datos.fecha_reserva,
      p_id_turno: datos.id_turno,
      p_adicionales: datos.adicionales ?? [],
      p_id_recurso: datos.id_recurso ?? null,
    });

    if (error) {
      throw new Error(
        /EXCLUSIVIDAD_DIARIA/.test(error.message)
          ? 'La unidad ya no está disponible para esa fecha.'
          : `Error al crear la reserva: ${error.message}`
      );
    }

    const resultado = data as ({ success: boolean; error_code?: string; message?: string } & Partial<ReservaTurnoCreada>) | null;

    if (!resultado?.success) {
      throw new Error(
        resultado?.message ||
        `No se pudo crear la reserva (${resultado?.error_code || 'ERROR_DESCONOCIDO'}).`
      );
    }

    await logSystemEvent({
      level: 'info',
      source: 'reservas',
      event: 'RESERVA_CREATED',
      message: 'Reserva por turno creada correctamente',
      requestId,
      metadata: {
        ...metadata,
        id_reserva: resultado.id_reserva,
        id_recurso: resultado.id_recurso,
        estado_reserva: resultado.estado_reserva,
        costo_reserva: resultado.costo_reserva,
      },
    });

    const creada = await aplicarCobroTotal(supabase, resultado, datos.fecha_reserva);
    revalidatePath('/reservas');

    return creada as ReservaTurnoCreada;
  } catch (error) {
    await logSystemEvent({
      level: 'error',
      source: 'reservas',
      event: 'RESERVA_CREATE_ERROR',
      message: error instanceof Error ? error.message : 'Error desconocido al crear la reserva por turno',
      requestId,
      metadata,
    });

    throw error;
  }
}
