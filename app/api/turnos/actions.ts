'use server';

import { createServerComponentClient } from '@supabase/auth-helpers-nextjs';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';

import { tienePermisoUsuario } from '@/lib/auth/tienePermisoUsuario';
import { obtenerPerfil } from '@/lib/auth/obtenerPerfil';
import { logSystemEvent } from '@/lib/logger';
import type { Permiso } from '@/lib/permisos';
import {
  codigoUnico,
  validarCantidadMaxima,
  validarEnteroPositivo,
  validarMontoSena,
  validarNombre,
  validarPersonasPorUnidad,
  validarPrecio,
  validarTurno,
} from '@/lib/catalogo';
import {
  DURACIONES_PADEL,
  claveCelda,
  contarTarifasFuturas,
  planificarCambios,
  preciosVigentes,
  type CambioTarifa,
  type TarifaFila,
} from '@/lib/tarifas-padel';
import type {
  TarifasPadelAdmin,
  AdicionalAdmin,
  AdicionalInput,
  CatalogoAdmin,
  TurnoAdmin,
  TurnoInput,
} from '@/types/turnos';

// Toda la configuración del catálogo (turnos, tarifas por categoría, adicionales y
// su disponibilidad) se guarda en tablas de Supabase: nada queda hardcodeado.
// Los cambios solo afectan reservas NUEVAS: cada reserva conserva el precio y el
// horario con que se creó (snapshot). ADMIN y GERENCIA únicamente; además las
// políticas RLS exigen es_gerencia_o_admin().

async function exigirPermiso(permiso: Permiso, mensaje: string) {
  if (!(await tienePermisoUsuario(permiso))) {
    throw new Error(mensaje);
  }
}

const exigirEdicion = () =>
  exigirPermiso('catalogo.editar', 'No tenés permisos para modificar turnos, tarifas y adicionales.');

async function auditar(evento: string, mensaje: string, metadata: Record<string, unknown>) {
  const perfil = await obtenerPerfil().catch(() => null);
  await logSystemEvent({
    level: 'info',
    source: 'catalogo',
    event: evento,
    message: mensaje,
    userId: perfil?.id ?? null,
    metadata,
  });
}

function aHora(valor: unknown): string {
  return String(valor ?? '').slice(0, 5);
}

export async function obtenerPermisosCatalogo() {
  const [puedeVer, puedeEditar] = await Promise.all([
    tienePermisoUsuario('catalogo.ver'),
    tienePermisoUsuario('catalogo.editar'),
  ]);
  return { puedeVer, puedeEditar };
}

export async function obtenerCatalogoAdmin(): Promise<CatalogoAdmin> {
  await exigirPermiso('catalogo.ver', 'No tenés permisos para ver turnos, tarifas y adicionales.');

  const supabase = createServerComponentClient({ cookies });

  const [categorias, turnos, tarifas, adicionales, adicionalesCategoria, unidades] = await Promise.all([
    supabase.from('recurso_categoria').select('*').order('id_categoria'),
    supabase.from('turno_catalogo').select('*').order('orden').order('id_turno'),
    supabase.from('tarifa_categoria').select('id_tarifa_categoria, id_categoria, tipo_cliente, precio, activo').eq('activo', true),
    supabase.from('adicional').select('*').order('id_adicional'),
    supabase.from('adicional_categoria').select('*'),
    supabase.from('recurso').select('id_categoria').eq('activo', true).not('id_categoria', 'is', null),
  ]);

  const fallo = [categorias, turnos, tarifas, adicionales, adicionalesCategoria, unidades].find(r => r.error);
  if (fallo?.error) {
    throw new Error(`No se pudo cargar el catálogo: ${fallo.error.message}`);
  }

  const cantidad = new Map<number, number>();
  for (const u of (unidades.data ?? []) as { id_categoria: number }[]) {
    cantidad.set(u.id_categoria, (cantidad.get(u.id_categoria) ?? 0) + 1);
  }

  return {
    categorias: (categorias.data ?? []).map((c: Record<string, unknown>) => ({
      ...(c as object),
      unidades: cantidad.get(c.id_categoria as number) ?? 0,
    })) as CatalogoAdmin['categorias'],
    turnos: (turnos.data ?? []).map((t: Record<string, unknown>) => ({
      ...(t as object),
      hora_inicio: aHora(t.hora_inicio),
      hora_fin: aHora(t.hora_fin),
    })) as CatalogoAdmin['turnos'],
    tarifas: (tarifas.data ?? []).map((t: Record<string, unknown>) => ({
      ...(t as object),
      precio: Number(t.precio),
    })) as CatalogoAdmin['tarifas'],
    adicionales: (adicionales.data ?? []).map((a: Record<string, unknown>) => ({
      ...(a as object),
      precio: Number(a.precio),
    })) as CatalogoAdmin['adicionales'],
    adicionalesCategoria: (adicionalesCategoria.data ?? []) as CatalogoAdmin['adicionalesCategoria'],
  };
}

// ---------------------------------------------------------------------------
// Turnos (catálogo compartido por Salón Grande, Salón Chico y Quinchos)
// ---------------------------------------------------------------------------
export async function crearTurno(input: TurnoInput): Promise<TurnoAdmin> {
  await exigirEdicion();
  const datos = validarTurno(input);

  const supabase = createServerComponentClient({ cookies });

  const { data: existentes } = await supabase.from('turno_catalogo').select('codigo');
  const codigo = codigoUnico(datos.nombre, (existentes ?? []).map((t: { codigo: string }) => t.codigo));

  const { data, error } = await supabase
    .from('turno_catalogo')
    .insert({ codigo, ...datos, activo: input.activo ?? true })
    .select('*')
    .single();

  if (error) {
    throw new Error(`No se pudo crear el turno: ${error.message}`);
  }

  await auditar('TURNO_CREATED', `Turno "${datos.nombre}" creado`, { id_turno: data.id_turno, ...datos });
  revalidatePath('/turnos');
  return { ...data, hora_inicio: aHora(data.hora_inicio), hora_fin: aHora(data.hora_fin) } as TurnoAdmin;
}

export async function actualizarTurno(id: number, input: TurnoInput): Promise<TurnoAdmin> {
  await exigirEdicion();
  const datos = validarTurno(input);

  const supabase = createServerComponentClient({ cookies });

  const { data, error } = await supabase
    .from('turno_catalogo')
    .update({ ...datos, ...(input.activo !== undefined ? { activo: input.activo } : {}) })
    .eq('id_turno', id)
    .select('*')
    .single();

  if (error) {
    throw new Error(`No se pudo actualizar el turno: ${error.message}`);
  }

  await auditar('TURNO_UPDATED', `Turno "${datos.nombre}" actualizado`, { id_turno: id, ...datos, activo: input.activo });
  revalidatePath('/turnos');
  return { ...data, hora_inicio: aHora(data.hora_inicio), hora_fin: aHora(data.hora_fin) } as TurnoAdmin;
}

export async function cambiarEstadoTurno(id: number, activo: boolean): Promise<void> {
  await exigirEdicion();
  const supabase = createServerComponentClient({ cookies });

  const { error } = await supabase.from('turno_catalogo').update({ activo }).eq('id_turno', id);
  if (error) {
    throw new Error(`No se pudo cambiar el estado del turno: ${error.message}`);
  }

  await auditar('TURNO_STATUS_CHANGED', `Turno ${activo ? 'activado' : 'desactivado'}`, { id_turno: id, activo });
  revalidatePath('/turnos');
}

// ---------------------------------------------------------------------------
// Categorías: capacidad, acceso por condición de socio y estado.
// La política de reserva diaria y la asignación automática son reglas de integridad
// del modelo y no se editan desde el panel.
// ---------------------------------------------------------------------------
export async function actualizarCategoria(
  idCategoria: number,
  input: {
    nombre: string;
    capacidad: number;
    acceso: 'TODOS' | 'SOLO_SOCIOS';
    activo: boolean;
    monto_sena?: number | string | null;
  }
): Promise<void> {
  await exigirEdicion();

  const nombre = validarNombre(input.nombre, 'El nombre');
  const capacidad = validarEnteroPositivo(input.capacidad, 'La capacidad');
  const montoSena = validarMontoSena(input.monto_sena);
  if (input.acceso !== 'TODOS' && input.acceso !== 'SOLO_SOCIOS') {
    throw new Error('El acceso no es válido.');
  }

  const supabase = createServerComponentClient({ cookies });

  const { data: categoria } = await supabase
    .from('recurso_categoria')
    .select('modo_reserva')
    .eq('id_categoria', idCategoria)
    .maybeSingle();

  if (!categoria) {
    throw new Error('La categoría no existe.');
  }
  if (categoria.modo_reserva !== 'TURNO') {
    throw new Error('Solo se configuran desde acá las categorías que se reservan por turno.');
  }

  const { error } = await supabase
    .from('recurso_categoria')
    .update({ nombre, capacidad, acceso: input.acceso, activo: Boolean(input.activo), monto_sena: montoSena })
    .eq('id_categoria', idCategoria);

  if (error) {
    throw new Error(`No se pudo actualizar la categoría: ${error.message}`);
  }

  await auditar('CATEGORIA_UPDATED', `Categoría "${nombre}" actualizada`, {
    id_categoria: idCategoria, nombre, capacidad, acceso: input.acceso, activo: input.activo, monto_sena: montoSena,
  });
  revalidatePath('/turnos');
}

// ---------------------------------------------------------------------------
// Tarifas por categoría (importe por reserva completa)
// ---------------------------------------------------------------------------
export async function guardarTarifaCategoria(input: {
  id_categoria: number;
  tipo_cliente: 'SOCIO' | 'NO_SOCIO';
  precio: number;
}): Promise<void> {
  await exigirEdicion();

  if (input.tipo_cliente !== 'SOCIO' && input.tipo_cliente !== 'NO_SOCIO') {
    throw new Error('El tipo de cliente no es válido.');
  }
  const precio = validarPrecio(input.precio);

  const supabase = createServerComponentClient({ cookies });

  const { data: categoria } = await supabase
    .from('recurso_categoria')
    .select('modo_reserva')
    .eq('id_categoria', input.id_categoria)
    .maybeSingle();

  if (!categoria || categoria.modo_reserva !== 'TURNO') {
    throw new Error('La categoría no existe o no se reserva por turno.');
  }

  const { data: vigente, error: errorBusqueda } = await supabase
    .from('tarifa_categoria')
    .select('id_tarifa_categoria, precio')
    .eq('id_categoria', input.id_categoria)
    .eq('tipo_cliente', input.tipo_cliente)
    .eq('activo', true)
    .is('vigente_desde', null)
    .is('vigente_hasta', null)
    .maybeSingle();

  if (errorBusqueda) {
    throw new Error(`No se pudo consultar la tarifa: ${errorBusqueda.message}`);
  }

  const { error } = vigente
    ? await supabase.from('tarifa_categoria').update({ precio }).eq('id_tarifa_categoria', vigente.id_tarifa_categoria)
    : await supabase.from('tarifa_categoria').insert({
        id_categoria: input.id_categoria,
        tipo_cliente: input.tipo_cliente,
        precio,
      });

  if (error) {
    throw new Error(`No se pudo guardar la tarifa: ${error.message}`);
  }

  await auditar('TARIFA_CATEGORIA_SAVED', 'Tarifa por categoría guardada', {
    id_categoria: input.id_categoria,
    tipo_cliente: input.tipo_cliente,
    precio_anterior: vigente ? Number(vigente.precio) : null,
    precio_nuevo: precio,
  });
  revalidatePath('/turnos');
}

// Quita la tarifa (desactiva): esa condición de cliente deja de poder reservar la categoría.
export async function quitarTarifaCategoria(idCategoria: number, tipoCliente: 'SOCIO' | 'NO_SOCIO'): Promise<void> {
  await exigirEdicion();
  const supabase = createServerComponentClient({ cookies });

  const { error } = await supabase
    .from('tarifa_categoria')
    .update({ activo: false })
    .eq('id_categoria', idCategoria)
    .eq('tipo_cliente', tipoCliente)
    .eq('activo', true);

  if (error) {
    throw new Error(`No se pudo quitar la tarifa: ${error.message}`);
  }

  await auditar('TARIFA_CATEGORIA_REMOVED', 'Tarifa por categoría quitada', {
    id_categoria: idCategoria,
    tipo_cliente: tipoCliente,
  });
  revalidatePath('/turnos');
}

// ---------------------------------------------------------------------------
// Adicionales (vajilla, horno eléctrico, etc.) y su disponibilidad por categoría
// ---------------------------------------------------------------------------
function validarAdicional(input: AdicionalInput) {
  return {
    nombre: validarNombre(input.nombre),
    descripcion: input.descripcion?.trim() ? input.descripcion.trim().slice(0, 300) : null,
    precio: validarPrecio(input.precio),
    personas_por_unidad: validarPersonasPorUnidad(input.personas_por_unidad),
  };
}

export async function crearAdicional(input: AdicionalInput): Promise<AdicionalAdmin> {
  await exigirEdicion();
  const datos = validarAdicional(input);

  const supabase = createServerComponentClient({ cookies });

  const { data: existentes } = await supabase.from('adicional').select('codigo');
  const codigo = codigoUnico(datos.nombre, (existentes ?? []).map((a: { codigo: string }) => a.codigo));

  const { data, error } = await supabase
    .from('adicional')
    .insert({ codigo, ...datos, activo: input.activo ?? true })
    .select('*')
    .single();

  if (error) {
    throw new Error(`No se pudo crear el adicional: ${error.message}`);
  }

  await auditar('ADICIONAL_CREATED', `Adicional "${datos.nombre}" creado`, { id_adicional: data.id_adicional, ...datos });
  revalidatePath('/turnos');
  return { ...data, precio: Number(data.precio) } as AdicionalAdmin;
}

export async function actualizarAdicional(id: number, input: AdicionalInput): Promise<AdicionalAdmin> {
  await exigirEdicion();
  const datos = validarAdicional(input);

  const supabase = createServerComponentClient({ cookies });

  const { data: anterior } = await supabase.from('adicional').select('precio').eq('id_adicional', id).maybeSingle();

  const { data, error } = await supabase
    .from('adicional')
    .update({ ...datos, ...(input.activo !== undefined ? { activo: input.activo } : {}) })
    .eq('id_adicional', id)
    .select('*')
    .single();

  if (error) {
    throw new Error(`No se pudo actualizar el adicional: ${error.message}`);
  }

  await auditar('ADICIONAL_UPDATED', `Adicional "${datos.nombre}" actualizado`, {
    id_adicional: id,
    precio_anterior: anterior ? Number(anterior.precio) : null,
    ...datos,
    activo: input.activo,
  });
  revalidatePath('/turnos');
  return { ...data, precio: Number(data.precio) } as AdicionalAdmin;
}

export async function guardarAdicionalCategoria(input: {
  id_adicional: number;
  id_categoria: number;
  disponible: boolean;
  cantidad_maxima: number;
}): Promise<void> {
  await exigirEdicion();
  const cantidadMaxima = validarCantidadMaxima(input.cantidad_maxima);

  const supabase = createServerComponentClient({ cookies });

  const { data: categoria } = await supabase
    .from('recurso_categoria')
    .select('modo_reserva')
    .eq('id_categoria', input.id_categoria)
    .maybeSingle();

  if (!categoria || categoria.modo_reserva !== 'TURNO') {
    throw new Error('La categoría no existe o no se reserva por turno.');
  }

  const { error } = await supabase
    .from('adicional_categoria')
    .upsert(
      {
        id_adicional: input.id_adicional,
        id_categoria: input.id_categoria,
        disponible: Boolean(input.disponible),
        cantidad_maxima: cantidadMaxima,
      },
      { onConflict: 'id_adicional,id_categoria' }
    );

  if (error) {
    throw new Error(`No se pudo guardar la disponibilidad del adicional: ${error.message}`);
  }

  await auditar('ADICIONAL_CATEGORIA_SAVED', 'Disponibilidad de adicional guardada', {
    id_adicional: input.id_adicional,
    id_categoria: input.id_categoria,
    disponible: input.disponible,
    cantidad_maxima: cantidadMaxima,
  });
  revalidatePath('/turnos');
}

// ---------------------------------------------------------------------------
// Tarifas de Pádel (tabla `tarifa`: una fila por cancha, tipo de cliente y duración)
// ---------------------------------------------------------------------------
const hoyArgentina = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Catamarca' }).format(new Date());

async function cargarCanchasPadel(supabase: ReturnType<typeof createServerComponentClient>) {
  const { data, error } = await supabase
    .from('recurso')
    .select('id_recurso, nombre')
    .eq('activo', true)
    .eq('deporte', 'PADEL');

  if (error) {
    throw new Error(`No se pudieron cargar las canchas: ${error.message}`);
  }

  return ((data ?? []) as { id_recurso: number; nombre: string }[]).sort((a, b) =>
    a.nombre.localeCompare(b.nombre, 'es', { numeric: true, sensitivity: 'base' })
  );
}

async function cargarTarifasPadel(supabase: ReturnType<typeof createServerComponentClient>, ids: number[]) {
  if (ids.length === 0) return [] as TarifaFila[];

  const { data, error } = await supabase
    .from('tarifa')
    .select('id_tarifa, id_recurso, tipo_cliente, duracion_minutos, precio, vigente_desde, vigente_hasta, activo')
    .in('id_recurso', ids)
    .eq('activo', true);

  if (error) {
    throw new Error(`No se pudieron cargar las tarifas: ${error.message}`);
  }

  return (data ?? []) as TarifaFila[];
}

export async function obtenerTarifasPadel(): Promise<TarifasPadelAdmin> {
  await exigirPermiso('catalogo.ver', 'No tenés permisos para ver turnos, tarifas y adicionales.');

  const supabase = createServerComponentClient({ cookies });
  const canchas = await cargarCanchasPadel(supabase);
  const filas = await cargarTarifasPadel(supabase, canchas.map(c => c.id_recurso));
  const hoy = hoyArgentina();

  return {
    canchas: canchas.map(c => ({ ...c, precios: preciosVigentes(filas, c.id_recurso, hoy) })),
    futuras: contarTarifasFuturas(filas, hoy),
  };
}

// Guarda los precios pedidos (ver guardarTarifasPadel). Los cambios solo afectan reservas NUEVAS (cada reserva
// conserva el precio con que se creó). Devuelve cuántas tarifas se modificaron o crearon.
async function ejecutarGuardadoTarifasPadel(cambios: CambioTarifa[]): Promise<{ actualizadas: number; creadas: number; sinCambio: number }> {
  await exigirEdicion();

  if (!Array.isArray(cambios) || cambios.length === 0 || cambios.length > 200) {
    throw new Error('No hay precios para guardar.');
  }

  const supabase = createServerComponentClient({ cookies });
  const canchas = await cargarCanchasPadel(supabase);
  const idsValidos = new Set(canchas.map(c => c.id_recurso));
  const vistos = new Set<string>();
  const limpios: CambioTarifa[] = [];

  for (const c of cambios) {
    if (!idsValidos.has(Number(c.id_recurso))) {
      throw new Error('Una de las canchas no existe o no está activa.');
    }
    if (c.tipo_cliente !== 'SOCIO' && c.tipo_cliente !== 'NO_SOCIO') {
      throw new Error('El tipo de cliente no es válido.');
    }
    if (!(DURACIONES_PADEL as readonly number[]).includes(Number(c.duracion_minutos))) {
      throw new Error('La duración debe ser de 90 o 120 minutos.');
    }

    const precio = validarPrecio(c.precio);
    if (precio <= 0) {
      throw new Error('El precio de una cancha debe ser mayor a 0.');
    }

    const clave = `${c.id_recurso}|${claveCelda(c.tipo_cliente, Number(c.duracion_minutos))}`;
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    limpios.push({ id_recurso: Number(c.id_recurso), tipo_cliente: c.tipo_cliente, duracion_minutos: Number(c.duracion_minutos), precio });
  }

  const filas = await cargarTarifasPadel(supabase, Array.from(idsValidos));
  const plan = planificarCambios(filas, limpios, hoyArgentina());

  // Si faltan las políticas de Supabase, un UPDATE no falla: afecta 0 filas. Se detecta acá.
  const mensajePermisos =
    'Supabase no permitió guardar el cambio. Falta ejecutar el SQL de permisos de tarifas (ver instrucciones).';

  for (const u of plan.actualizar) {
    const { data, error } = await supabase
      .from('tarifa')
      .update({ precio: u.precio })
      .eq('id_tarifa', u.id_tarifa)
      .select('id_tarifa');

    if (error) {
      throw new Error(`No se pudo guardar la tarifa: ${error.message}`);
    }
    if (!data || data.length === 0) {
      throw new Error(mensajePermisos);
    }
  }

  if (plan.insertar.length > 0) {
    const { data, error } = await supabase
      .from('tarifa')
      .insert(plan.insertar.map(i => ({ ...i, activo: true })))
      .select('id_tarifa');

    if (error) {
      throw new Error(error.code === '42501' ? mensajePermisos : `No se pudo crear la tarifa: ${error.message}`);
    }
    if (!data || data.length !== plan.insertar.length) {
      throw new Error(mensajePermisos);
    }
  }

  await auditar('TARIFA_PADEL_SAVED', 'Tarifas de Pádel guardadas', {
    cambios: [
      ...plan.actualizar.map(u => ({ ...u.cambio, precio_anterior: u.anterior })),
      ...plan.insertar.map(i => ({ ...i, precio_anterior: null })),
    ],
  });
  revalidatePath('/turnos');

  return { actualizadas: plan.actualizar.length, creadas: plan.insertar.length, sinCambio: plan.sinCambio };
}

// En producción Next oculta el mensaje de los errores lanzados por una server action,
// por eso el resultado (o el motivo del fallo) vuelve como dato y no como excepción.
export async function guardarTarifasPadel(
  cambios: CambioTarifa[]
): Promise<{ ok: true; actualizadas: number; creadas: number; sinCambio: number } | { ok: false; message: string }> {
  try {
    return { ok: true, ...(await ejecutarGuardadoTarifasPadel(cambios)) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "No se pudieron guardar las tarifas." };
  }
}
