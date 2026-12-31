// Lógica de las APIs externas (n8n / WhatsApp) para recursos reservados por TURNO:
// Salón Grande, Salón Chico y Quinchos.
//
// Principios:
//  * Supabase decide: disponibilidad, exclusividad diaria, asignación de unidad,
//    importes y vencimiento viven en las funciones SQL de la Fase 2. Este módulo
//    solo valida el formato de la entrada, traduce errores y arma las respuestas.
//  * Nunca se confía en precios, ids de recurso ni condición de socio enviados por
//    el cliente: el precio sale de la base, la unidad la asigna la base y la
//    condición de socio se lee de cliente.tipo_cliente por chat_id.
//  * Sin imports con alias (@/): se puede probar con `node --test` (tests/).
import type { SupabaseClient } from '@supabase/supabase-js';

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------
export interface RespuestaHandler {
  status: number;
  body: {
    success: boolean;
    data?: unknown;
    message?: string;
    error?: string;
  };
}

export type LogExterno = (evento: {
  level: 'info' | 'warning' | 'error';
  event: string;
  message: string;
  metadata?: Record<string, unknown>;
}) => Promise<void>;

export interface AdicionalSolicitado {
  codigo: string;
  cantidad: number;
}

interface ResultadoRpc {
  success: boolean;
  error_code?: string;
  message?: string;
  motivo?: string;
  [clave: string]: unknown;
}

interface ClienteBasico {
  id_cliente: number;
  nombre: string;
  apellido: string;
  telefono: string | null;
  chat_id: string;
  tipo_cliente: string;
}

// ---------------------------------------------------------------------------
// Validación de entrada
// ---------------------------------------------------------------------------
export function esFechaISOValida(valor: unknown): valor is string {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const [anio, mes, dia] = valor.split('-').map(Number);
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  return (
    fecha.getUTCFullYear() === anio &&
    fecha.getUTCMonth() === mes - 1 &&
    fecha.getUTCDate() === dia
  );
}

// El código de categoría (SALON_GRANDE, SALON_CHICO, QUINCHO...) se valida solo en
// formato; si existe o no lo decide la base (la lista NO está hardcodeada acá).
export function normalizarCategoria(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const codigo = valor.trim().toUpperCase().replace(/[\s-]+/g, '_');
  return /^[A-Z][A-Z0-9_]{1,39}$/.test(codigo) ? codigo : null;
}

export function normalizarChatId(valor: unknown): string | null {
  if (typeof valor === 'number' && Number.isSafeInteger(valor)) return String(valor);
  if (typeof valor !== 'string') return null;
  const limpio = valor.trim();
  return limpio.length > 0 && limpio.length <= 40 ? limpio : null;
}

// Devuelve únicamente {codigo, cantidad}: cualquier otro campo enviado (precio,
// subtotal, etc.) se descarta, el importe lo calcula la base.
export function normalizarAdicionales(
  valor: unknown
): { ok: true; adicionales: AdicionalSolicitado[] } | { ok: false; error: string } {
  if (valor === undefined || valor === null || valor === '') {
    return { ok: true, adicionales: [] };
  }

  if (!Array.isArray(valor)) {
    return { ok: false, error: 'adicionales debe ser una lista de {codigo, cantidad}.' };
  }

  if (valor.length > 20) {
    return { ok: false, error: 'Se enviaron demasiados adicionales.' };
  }

  const resultado: AdicionalSolicitado[] = [];

  for (const item of valor) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return { ok: false, error: 'Cada adicional debe tener codigo y cantidad.' };
    }

    const { codigo, cantidad } = item as Record<string, unknown>;

    if (typeof codigo !== 'string' || !/^[A-Za-z][A-Za-z0-9_ -]{0,39}$/.test(codigo.trim())) {
      return { ok: false, error: 'El código de un adicional no es válido.' };
    }

    let n: number;
    if (typeof cantidad === 'number') {
      n = cantidad;
    } else if (typeof cantidad === 'string' && /^\d{1,4}$/.test(cantidad.trim())) {
      n = Number(cantidad.trim());
    } else {
      return { ok: false, error: `La cantidad de "${codigo}" no es válida.` };
    }

    if (!Number.isInteger(n) || n < 0 || n > 1000) {
      return { ok: false, error: `La cantidad de "${codigo}" no es válida.` };
    }

    resultado.push({ codigo: codigo.trim().toUpperCase().replace(/[\s-]+/g, '_'), cantidad: n });
  }

  return { ok: true, adicionales: resultado };
}

// Campos de la conversación (user_context) para reservas por turno. A diferencia de
// normalizarAdicionales, acá se distingue "todavía no se preguntó" (null) de "no quiere
// adicionales" ([]), porque el bot pregunta por ellos una sola vez.
export function normalizarContextoTurno(body: {
  categoria?: unknown;
  turno?: unknown;
  adicionales?: unknown;
}):
  | { ok: true; categoria: string | null; turno: string | null; adicionales: AdicionalSolicitado[] | null }
  | { ok: false; error: string } {
  const vacio = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

  let categoria: string | null = null;
  if (!vacio(body.categoria)) {
    categoria = normalizarCategoria(body.categoria);
    if (!categoria) return { ok: false, error: 'categoria no es válida.' };
  }

  let turno: string | null = null;
  if (!vacio(body.turno)) {
    const codigo =
      typeof body.turno === 'string' ? body.turno.trim().toUpperCase().replace(/[\s-]+/g, '_') : '';
    if (!/^[A-Z0-9_]{1,40}$/.test(codigo)) return { ok: false, error: 'turno no es válido.' };
    turno = codigo;
  }

  let adicionales: AdicionalSolicitado[] | null = null;
  if (!vacio(body.adicionales)) {
    const r = normalizarAdicionales(body.adicionales);
    if (!r.ok) return { ok: false, error: r.error };
    adicionales = r.adicionales;
  }

  return { ok: true, categoria, turno, adicionales };
}

// Una solicitud de reserva es "por turno" si trae categoría o turno. Si no, sigue
// el flujo de Pádel (id_recurso + duración) sin ningún cambio.
export function esSolicitudPorTurno(body: unknown): boolean {
  if (typeof body !== 'object' || body === null) return false;
  const b = body as Record<string, unknown>;
  const presente = (v: unknown) => v !== undefined && v !== null && v !== '';
  return presente(b.categoria) || presente(b.id_turno) || presente(b.turno);
}

// ---------------------------------------------------------------------------
// Errores de la base -> HTTP
// ---------------------------------------------------------------------------
export function statusHttpParaError(codigo: string | undefined): number {
  switch (codigo) {
    case 'DATOS_INCOMPLETOS':
    case 'FECHA_INVALIDA':
    case 'ADICIONAL_INVALIDO':
    case 'CANTIDAD_ADICIONAL_INVALIDA':
    case 'CATEGORIA_NO_ES_TURNO':
      return 400;
    case 'ACCESO_SOLO_SOCIOS':
      return 403;
    case 'CLIENTE_NO_ENCONTRADO':
    case 'CATEGORIA_NO_ENCONTRADA':
    case 'TURNO_NO_ENCONTRADO':
      return 404;
    case 'TARIFA_NO_ENCONTRADA':
    case 'ADICIONAL_NO_DISPONIBLE':
    case 'CANTIDAD_ADICIONAL_EXCEDIDA':
    case 'TURNO_PASADO':
    case 'VOUCHER_NO_APLICA':
      return 422;
    default:
      return 409; // SIN_DISPONIBILIDAD, EXCLUSIVIDAD_DIARIA y cualquier otro rechazo de negocio
  }
}

function fallo(status: number, error: string, data?: unknown): RespuestaHandler {
  return { status, body: { success: false, error, ...(data !== undefined ? { data } : {}) } };
}

function errorDeRpc(error: { code?: string; message?: string; details?: string }): RespuestaHandler {
  // El trigger de exclusividad diaria es la última defensa: si dispara, es un conflicto de negocio.
  if (error.code === '23505' || /EXCLUSIVIDAD_DIARIA/.test(error.message ?? '')) {
    return fallo(409, 'La unidad ya no está disponible para esa fecha.', {
      error_code: 'SIN_DISPONIBILIDAD',
      motivo: 'EXCLUSIVIDAD_DIARIA',
    });
  }
  return fallo(500, `Error de base de datos: ${error.message ?? 'desconocido'}`);
}

// ---------------------------------------------------------------------------
// Cliente
// ---------------------------------------------------------------------------
async function buscarClientePorChatId(
  supabase: SupabaseClient,
  chatId: string
): Promise<{ cliente?: ClienteBasico; respuesta?: RespuestaHandler }> {
  const { data, error } = await supabase
    .from('cliente')
    .select('id_cliente, nombre, apellido, telefono, chat_id, tipo_cliente')
    .eq('chat_id', chatId)
    .maybeSingle();

  if (error) {
    return { respuesta: fallo(500, `Error al buscar el cliente: ${error.message}`) };
  }
  if (!data) {
    return { respuesta: fallo(404, 'Cliente no encontrado. Debe registrarse primero.') };
  }
  return { cliente: data as ClienteBasico };
}

// ---------------------------------------------------------------------------
// Turno: id_turno o código (PRIMER / SEGUNDO / INTERMEDIO). Los turnos viven en la
// tabla turno_catalogo; acá solo se resuelve a su id.
// ---------------------------------------------------------------------------
async function resolverIdTurno(
  supabase: SupabaseClient,
  body: Record<string, unknown>
): Promise<{ idTurno?: number; respuesta?: RespuestaHandler }> {
  const idCrudo = body.id_turno;
  const codigoCrudo = body.turno;

  let idNumerico: number | undefined;
  if (idCrudo !== undefined && idCrudo !== null && idCrudo !== '') {
    const n = typeof idCrudo === 'string' && /^\d{1,9}$/.test(idCrudo.trim()) ? Number(idCrudo) : idCrudo;
    if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0) {
      return { respuesta: fallo(400, 'id_turno no es válido.') };
    }
    idNumerico = n;
  }

  let codigo: string | undefined;
  if (codigoCrudo !== undefined && codigoCrudo !== null && codigoCrudo !== '') {
    if (typeof codigoCrudo !== 'string' || !/^[A-Za-z0-9_ .-]{1,40}$/.test(codigoCrudo.trim())) {
      return { respuesta: fallo(400, 'turno no es válido.') };
    }
    codigo = codigoCrudo.trim().toUpperCase().replace(/[\s-]+/g, '_');
  }

  if (idNumerico === undefined && codigo === undefined) {
    return { respuesta: fallo(400, 'Debe indicar el turno (id_turno o turno).') };
  }

  if (codigo !== undefined) {
    const { data, error } = await supabase
      .from('turno_catalogo')
      .select('id_turno')
      .eq('codigo', codigo)
      .eq('activo', true)
      .maybeSingle();

    if (error) return { respuesta: fallo(500, `Error al consultar el turno: ${error.message}`) };
    if (!data) return { respuesta: fallo(404, 'El turno no existe o está inactivo.') };

    if (idNumerico !== undefined && idNumerico !== data.id_turno) {
      return { respuesta: fallo(400, 'id_turno y turno no coinciden.') };
    }
    return { idTurno: data.id_turno as number };
  }

  return { idTurno: idNumerico };
}

// ---------------------------------------------------------------------------
// Disponibilidad por turno (solo lectura)
// ---------------------------------------------------------------------------
// Días (MM-DD) en que el predio permanece cerrado: no se ofrecen como alternativa.
// Deben coincidir con los que informa el asistente de WhatsApp.
const DIAS_CERRADOS = ['12-24', '12-25', '12-31', '01-01'];

interface TurnoDisponibilidad {
  disponible?: boolean;
  [clave: string]: unknown;
}

function hoyArgentina(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
}

function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

// Turnos libres por día de la semana (lunes a domingo) de la fecha pedida, sin fechas
// pasadas ni días cerrados. `omitir` excluye la fecha pedida cuando ya se sabe que está completa. La disponibilidad de cada día la decide la base,
// incluida la regla de una reserva por unidad y por día.
async function consultarSemana(
  supabase: SupabaseClient,
  categoria: string,
  fecha: string,
  idCliente: number | null,
  hoy: string,
  omitir?: string
) {
  const diaSemana = new Date(`${fecha}T00:00:00Z`).getUTCDay(); // 0 = domingo
  const lunes = sumarDias(fecha, -((diaSemana + 6) % 7));
  const candidatas = Array.from({ length: 7 }, (_, i) => sumarDias(lunes, i)).filter(
    (f) => f !== omitir && f >= hoy && !DIAS_CERRADOS.includes(f.slice(5))
  );

  const dias = await Promise.all(
    candidatas.map(async (f) => {
      const { data, error } = await supabase.rpc('consultar_disponibilidad_turnos', {
        p_categoria: categoria,
        p_fecha: f,
        p_id_cliente: idCliente,
      });
      const resultado = data as ResultadoRpc | null;
      if (error || !resultado?.success) return null;
      const turnos = ((resultado.turnos ?? []) as TurnoDisponibilidad[]).filter((t) => t.disponible);
      return turnos.length > 0 ? { fecha: f, turnos } : null;
    })
  );

  return { desde: lunes, hasta: sumarDias(lunes, 6), dias: dias.filter((d) => d !== null) };
}

export async function consultarDisponibilidadTurnosExterna(
  supabase: SupabaseClient,
  params: { categoria: unknown; fecha: unknown; chatId?: unknown; semanaCompleta?: boolean },
  hoy: string = hoyArgentina()
): Promise<RespuestaHandler> {
  const categoria = normalizarCategoria(params.categoria);
  if (!categoria) return fallo(400, 'categoria no es válida.');
  if (!esFechaISOValida(params.fecha)) return fallo(400, 'La fecha debe tener formato YYYY-MM-DD');

  let idCliente: number | null = null;
  if (params.chatId !== undefined && params.chatId !== null && params.chatId !== '') {
    const chatId = normalizarChatId(params.chatId);
    if (!chatId) return fallo(400, 'chat_id no es válido.');
    const { cliente, respuesta } = await buscarClientePorChatId(supabase, chatId);
    if (respuesta) return respuesta;
    idCliente = cliente!.id_cliente;
  }

  const { data, error } = await supabase.rpc('consultar_disponibilidad_turnos', {
    p_categoria: categoria,
    p_fecha: params.fecha,
    p_id_cliente: idCliente,
  });

  if (error) return errorDeRpc(error);

  const resultado = data as ResultadoRpc | null;
  if (!resultado?.success) {
    return fallo(
      statusHttpParaError(resultado?.error_code),
      resultado?.message || 'No se pudo consultar la disponibilidad.',
      resultado ?? undefined
    );
  }

  const { success: _success, ...datos } = resultado;
  void _success;

  // Se agrega la semana si la pidieron o si el día pedido no tiene ningún turno libre.
  const turnos = (datos.turnos ?? []) as TurnoDisponibilidad[];
  const diaCompleto = turnos.length > 0 && !turnos.some((t) => t.disponible);
  const semana = params.semanaCompleta
    ? await consultarSemana(supabase, categoria, params.fecha, idCliente, hoy)
    : diaCompleto
      ? await consultarSemana(supabase, categoria, params.fecha, idCliente, hoy, params.fecha)
      : undefined;

  return {
    status: 200,
    body: {
      success: true,
      data: semana ? { ...datos, semana, semana_completa: params.semanaCompleta === true } : datos,
      message: `Disponibilidad de ${categoria} para el ${params.fecha}`,
    },
  };
}

// ---------------------------------------------------------------------------
// Cálculo de precio (única fuente: calcular_precio_turno)
// ---------------------------------------------------------------------------
export async function calcularPrecioTurnoExterno(
  supabase: SupabaseClient,
  body: Record<string, unknown>
): Promise<RespuestaHandler> {
  const chatId = normalizarChatId(body.chat_id);
  if (!chatId) return fallo(400, 'Campo requerido: chat_id');

  const categoria = normalizarCategoria(body.categoria);
  if (!categoria) return fallo(400, 'categoria no es válida.');

  const fecha = body.fecha ?? body.fecha_reserva;
  if (!esFechaISOValida(fecha)) return fallo(400, 'La fecha debe tener formato YYYY-MM-DD');

  const adicionales = normalizarAdicionales(body.adicionales);
  if (!adicionales.ok) return fallo(400, adicionales.error);

  const { cliente, respuesta } = await buscarClientePorChatId(supabase, chatId);
  if (respuesta) return respuesta;

  const { data, error } = await supabase.rpc('calcular_precio_turno', {
    p_id_cliente: cliente!.id_cliente,
    p_categoria: categoria,
    p_fecha: fecha,
    p_adicionales: adicionales.adicionales,
  });

  if (error) return errorDeRpc(error);

  const resultado = data as ResultadoRpc | null;
  if (!resultado?.success) {
    return fallo(
      statusHttpParaError(resultado?.error_code),
      resultado?.message || 'No se pudo calcular el precio.',
      resultado ?? undefined
    );
  }

  const { success: _success, ...datos } = resultado;
  void _success;
  return { status: 200, body: { success: true, data: datos, message: 'Precio calculado correctamente.' } };
}

// ---------------------------------------------------------------------------
// Creación de reserva por turno (atómica en crear_reserva_turno)
// ---------------------------------------------------------------------------
const COLUMNAS_RESERVA_TURNO = `
  id_reserva, id_cliente, id_recurso, fecha_reserva, hora_inicio, hora_fin, duracion_minutos,
  estado_reserva, costo_reserva, costo_base, monto_descuento, costo_adicionales,
  id_descuento, id_voucher, id_turno, inicio_local, fin_local, precio_total,
  fecha_expiracion_pago, created_at, updated_at
`;

export async function crearReservaTurnoExterna(
  supabase: SupabaseClient,
  body: Record<string, unknown>,
  log: LogExterno
): Promise<RespuestaHandler> {
  const chatId = normalizarChatId(body.chat_id);
  if (!chatId) return fallo(400, 'Campos requeridos: chat_id, categoria, fecha_reserva, turno');

  const categoria = normalizarCategoria(body.categoria);
  if (!categoria) return fallo(400, 'categoria es requerida y debe ser válida.');

  if (!esFechaISOValida(body.fecha_reserva)) {
    return fallo(400, 'fecha_reserva debe tener formato YYYY-MM-DD');
  }

  const adicionales = normalizarAdicionales(body.adicionales);
  if (!adicionales.ok) return fallo(400, adicionales.error);

  // Los vouchers y descuentos son exclusivos de Pádel.
  if (typeof body.codigo_voucher === 'string' && body.codigo_voucher.trim() !== '') {
    return fallo(422, 'Los vouchers solo aplican a reservas de Pádel.', {
      error_code: 'VOUCHER_NO_APLICA',
    });
  }

  const turno = await resolverIdTurno(supabase, body);
  if (turno.respuesta) return turno.respuesta;

  const { cliente, respuesta } = await buscarClientePorChatId(supabase, chatId);
  if (respuesta) return respuesta;

  const metadataBase = {
    id_cliente: cliente!.id_cliente,
    chat_id: chatId,
    categoria,
    fecha_reserva: body.fecha_reserva,
    id_turno: turno.idTurno,
    adicionales: adicionales.adicionales,
  };

  // NOTA: no se envían id_recurso ni importes. La base asigna la unidad y calcula todo.
  const { data, error } = await supabase.rpc('crear_reserva_turno', {
    p_id_cliente: cliente!.id_cliente,
    p_categoria: categoria,
    p_fecha: body.fecha_reserva,
    p_id_turno: turno.idTurno,
    p_adicionales: adicionales.adicionales,
  });

  if (error) {
    await log({
      level: error.code === '23505' ? 'warning' : 'error',
      event: error.code === '23505' ? 'RESERVA_EXTERNAL_REJECTED' : 'RESERVA_EXTERNAL_ERROR',
      message: `Error al crear la reserva por turno: ${error.message}`,
      metadata: { ...metadataBase, codigo_db: error.code },
    });
    return errorDeRpc(error);
  }

  const resultado = data as ResultadoRpc | null;

  if (!resultado?.success) {
    await log({
      level: 'warning',
      event: 'RESERVA_EXTERNAL_REJECTED',
      message: resultado?.message || 'La reserva por turno fue rechazada',
      metadata: { ...metadataBase, error_code: resultado?.error_code, motivo: resultado?.motivo },
    });
    return fallo(
      statusHttpParaError(resultado?.error_code),
      resultado?.message || 'No fue posible crear la reserva.',
      resultado ?? undefined
    );
  }

  await log({
    level: 'info',
    event: 'RESERVA_EXTERNAL_CREATED',
    message: 'Reserva por turno creada correctamente desde n8n',
    metadata: {
      ...metadataBase,
      id_reserva: resultado.id_reserva,
      id_recurso: resultado.id_recurso,
      costo_reserva: resultado.costo_reserva,
      costo_adicionales: resultado.costo_adicionales,
      tipo_cliente: cliente!.tipo_cliente,
    },
  });

  const { data: reserva, error: reservaError } = await supabase
    .from('reserva')
    .select(COLUMNAS_RESERVA_TURNO)
    .eq('id_reserva', resultado.id_reserva)
    .single();

  if (reservaError || !reserva) {
    return fallo(500, 'La reserva fue creada pero no se pudo recuperar su información.');
  }

  const requierePago = resultado.requiere_pago !== false;
  const nombreRecurso = String(resultado.recurso_nombre ?? '');

  return {
    status: 200,
    body: {
      success: true,
      data: {
        ...reserva,
        cliente: {
          id_cliente: cliente!.id_cliente,
          nombre: cliente!.nombre,
          apellido: cliente!.apellido,
          telefono: cliente!.telefono,
          chat_id: cliente!.chat_id,
          tipo_cliente: cliente!.tipo_cliente,
        },
        // Unidad asignada por la base (para quinchos se informa al cliente recién ahora).
        recurso: {
          id_recurso: resultado.id_recurso,
          nombre: nombreRecurso,
          categoria: resultado.categoria,
        },
        turno: {
          id_turno: resultado.id_turno,
          nombre: resultado.turno,
          hora_inicio: resultado.hora_inicio,
          hora_fin: resultado.hora_fin,
          inicio_local: resultado.inicio_local,
          fin_local: resultado.fin_local,
        },
        adicionales: resultado.adicionales ?? [],
        tarifa: { tipo_cliente: cliente!.tipo_cliente, precio: resultado.costo_base },
        // costo_reserva = lo que se cobra online (la seña o el total). El saldo se abona en el predio.
        monto_a_pagar: resultado.costo_reserva,
        precio_total: resultado.precio_total ?? resultado.costo_reserva,
        saldo: resultado.saldo ?? 0,
        es_sena: resultado.es_sena === true,
        requiere_pago: requierePago,
        voucher: false,
      },
      message: requierePago
        ? `Reserva creada exitosamente para ${cliente!.nombre} ${cliente!.apellido}. ` +
          `Se asignó ${nombreRecurso}. Tiene 10 minutos para completar el pago${resultado.es_sena === true ? ' de la seña' : ''}.`
        : `Reserva confirmada para ${cliente!.nombre} ${cliente!.apellido}. Se asignó ${nombreRecurso}. No requiere pago.`,
    },
  };
}

// ---------------------------------------------------------------------------
// Catálogo para el bot: categorías, tarifas, turnos y adicionales (todo desde la base)
// ---------------------------------------------------------------------------
interface FilaCategoria {
  id_categoria: number;
  codigo: string;
  nombre: string;
  modo_reserva: string;
  acceso: string;
  capacidad: number;
  una_reserva_diaria: boolean;
  asignacion_automatica: boolean;
  monto_sena: number | null;
}

export async function obtenerCatalogoExterno(
  supabase: SupabaseClient,
  hoy: string
): Promise<RespuestaHandler> {
  const [categorias, turnos, tarifas, adicionales, unidades] = await Promise.all([
    supabase
      .from('recurso_categoria')
      .select('id_categoria, codigo, nombre, modo_reserva, acceso, capacidad, una_reserva_diaria, asignacion_automatica, monto_sena')
      .eq('activo', true)
      .order('id_categoria'),
    supabase
      .from('turno_catalogo')
      .select('id_turno, codigo, nombre, hora_inicio, hora_fin, fin_dia_siguiente, orden')
      .eq('activo', true)
      .order('orden')
      .order('id_turno'),
    supabase
      .from('tarifa_categoria')
      .select('id_categoria, tipo_cliente, precio, vigente_desde, vigente_hasta')
      .eq('activo', true),
    supabase
      .from('adicional_categoria')
      .select('id_categoria, cantidad_maxima, disponible, adicional!inner(codigo, nombre, precio, personas_por_unidad, activo)')
      .eq('disponible', true),
    supabase
      .from('recurso')
      .select('id_categoria')
      .eq('activo', true)
      .eq('estado', 'DISPONIBLE')
      .not('id_categoria', 'is', null),
  ]);

  const errores = [categorias, turnos, tarifas, adicionales, unidades].find((r) => r.error);
  if (errores?.error) {
    return fallo(500, `Error al consultar el catálogo: ${errores.error.message}`);
  }

  const cantidadUnidades = new Map<number, number>();
  for (const u of (unidades.data ?? []) as { id_categoria: number }[]) {
    cantidadUnidades.set(u.id_categoria, (cantidadUnidades.get(u.id_categoria) ?? 0) + 1);
  }

  const turnosFormateados = ((turnos.data ?? []) as {
    id_turno: number; codigo: string; nombre: string; hora_inicio: string; hora_fin: string; fin_dia_siguiente: boolean;
  }[]).map((t) => ({
    id_turno: t.id_turno,
    codigo: t.codigo,
    nombre: t.nombre,
    hora_inicio: t.hora_inicio.slice(0, 5),
    hora_fin: t.hora_fin.slice(0, 5),
    fin_dia_siguiente: t.fin_dia_siguiente,
  }));

  const catalogo = ((categorias.data ?? []) as FilaCategoria[]).map((c) => {
    const tarifasCategoria: Record<string, number> = {};
    for (const t of (tarifas.data ?? []) as {
      id_categoria: number; tipo_cliente: string; precio: number; vigente_desde: string | null; vigente_hasta: string | null;
    }[]) {
      const vigente = (!t.vigente_desde || t.vigente_desde <= hoy) && (!t.vigente_hasta || t.vigente_hasta >= hoy);
      if (t.id_categoria === c.id_categoria && vigente) tarifasCategoria[t.tipo_cliente] = Number(t.precio);
    }

    const adicionalesCategoria = ((adicionales.data ?? []) as unknown as {
      id_categoria: number;
      cantidad_maxima: number;
      adicional: { codigo: string; nombre: string; precio: number; personas_por_unidad: number | null; activo: boolean } | { codigo: string; nombre: string; precio: number; personas_por_unidad: number | null; activo: boolean }[];
    }[])
      .filter((a) => a.id_categoria === c.id_categoria && a.cantidad_maxima > 0)
      .map((a) => ({ cantidad_maxima: a.cantidad_maxima, ad: Array.isArray(a.adicional) ? a.adicional[0] : a.adicional }))
      .filter((a) => a.ad?.activo)
      .map((a) => ({
        codigo: a.ad.codigo,
        nombre: a.ad.nombre,
        precio: Number(a.ad.precio),
        cantidad_maxima: a.cantidad_maxima,
        personas_por_unidad: a.ad.personas_por_unidad,
      }));

    return {
      codigo: c.codigo,
      nombre: c.nombre,
      modo_reserva: c.modo_reserva,
      acceso: c.acceso,
      capacidad: c.capacidad,
      unidades: cantidadUnidades.get(c.id_categoria) ?? 0,
      una_reserva_diaria: c.una_reserva_diaria,
      asignacion_automatica: c.asignacion_automatica,
      // Seña no reembolsable que se cobra online (null = se cobra el total); el saldo se abona en el predio.
      monto_sena: c.monto_sena == null ? null : Number(c.monto_sena),
      tarifas: tarifasCategoria,
      adicionales: adicionalesCategoria,
    };
  });

  return {
    status: 200,
    body: {
      success: true,
      data: { categorias: catalogo, turnos: turnosFormateados, moneda: 'ARS' },
    },
  };
}
