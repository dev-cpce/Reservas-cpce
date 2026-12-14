'use server';

import { createServerComponentClient } from '@supabase/auth-helpers-nextjs';
import { cookies } from 'next/headers';
import { RecursoBloqueo } from '@/types';
import { tienePermisoUsuario } from '@/lib/auth/tienePermisoUsuario';

/**
 * Obtiene todos los bloqueos de recursos.
 */
export async function obtenerBloqueos() {
  const permitido = await tienePermisoUsuario('bloqueos.ver');

  if (!permitido) {
    throw new Error(
      'No tenés permisos para ver los bloqueos.'
    );
  }

  const supabase = createServerComponentClient({ cookies });

  const { data, error } = await supabase
    .from('recurso_bloqueo')
    .select('*')
    .order('fecha', { ascending: false });

  if (error) {
    throw new Error(
      'No se pudieron cargar los bloqueos'
    );
  }

  return data || [];
}

/**
 * Obtiene un bloqueo por su ID.
 */
export async function obtenerBloqueoPorId(id: number) {
  const permitido = await tienePermisoUsuario('bloqueos.ver');

  if (!permitido) {
    throw new Error(
      'No tenés permisos para ver los bloqueos.'
    );
  }

  const supabase = createServerComponentClient({ cookies });

  const { data, error } = await supabase
    .from('recurso_bloqueo')
    .select('*')
    .eq('id_bloqueo', id)
    .single();

  if (error) {
    throw new Error(
      'No se pudo encontrar el bloqueo'
    );
  }

  return data;
}

/**
 * Crea un nuevo bloqueo.
 */
export async function crearBloqueo(
  bloqueo: Omit<
    RecursoBloqueo,
    'id_bloqueo' | 'created_at'
  >
) {
  const permitido = await tienePermisoUsuario(
    'bloqueos.crear'
  );

  if (!permitido) {
    throw new Error(
      'No tenés permisos para crear bloqueos.'
    );
  }

  const supabase = createServerComponentClient({ cookies });

  const { data, error } = await supabase
    .from('recurso_bloqueo')
    .insert([bloqueo])
    .select();

  if (error) {
    throw new Error(
      'No se pudo crear el bloqueo'
    );
  }

  return data?.[0];
}

/**
 * Crea varios bloqueos de una vez (múltiples recursos y/o rango de fechas).
 */
export async function crearBloqueosMultiples(
  bloqueos: Omit<
    RecursoBloqueo,
    'id_bloqueo' | 'created_at'
  >[]
) {
  const permitido = await tienePermisoUsuario(
    'bloqueos.crear'
  );

  if (!permitido) {
    throw new Error(
      'No tenés permisos para crear bloqueos.'
    );
  }

  if (!bloqueos.length || bloqueos.length > 1000) {
    throw new Error(
      'Cantidad de bloqueos inválida'
    );
  }

  const supabase = createServerComponentClient({ cookies });

  const { data, error } = await supabase
    .from('recurso_bloqueo')
    .insert(bloqueos)
    .select();

  if (error) {
    throw new Error(
      'No se pudieron crear los bloqueos'
    );
  }

  return data || [];
}

/**
 * Actualiza un bloqueo existente.
 */
export async function actualizarBloqueo(
  id: number,
  bloqueo: Partial<
    Omit<
      RecursoBloqueo,
      'id_bloqueo' | 'created_at'
    >
  >
) {
  const permitido = await tienePermisoUsuario(
    'bloqueos.editar'
  );

  if (!permitido) {
    throw new Error(
      'No tenés permisos para editar bloqueos.'
    );
  }

  const supabase = createServerComponentClient({ cookies });

  const { data, error } = await supabase
    .from('recurso_bloqueo')
    .update(bloqueo)
    .eq('id_bloqueo', id)
    .select();

  if (error) {
    throw new Error(
      'No se pudo actualizar el bloqueo'
    );
  }

  return data?.[0];
}

/**
 * Elimina un bloqueo por su ID.
 */
export async function eliminarBloqueo(id: number) {
  const permitido = await tienePermisoUsuario(
    'bloqueos.eliminar'
  );

  if (!permitido) {
    throw new Error(
      'No tenés permisos para eliminar bloqueos.'
    );
  }

  const supabase = createServerComponentClient({ cookies });

  const { error } = await supabase
    .from('recurso_bloqueo')
    .delete()
    .eq('id_bloqueo', id);

  if (error) {
    throw new Error(
      'No se pudo eliminar el bloqueo'
    );
  }

  return true;
}

/**
 * Activa o desactiva un bloqueo.
 */
export async function cambiarEstadoBloqueo(
  id: number,
  activo: boolean
) {
  const permitido = await tienePermisoUsuario(
    'bloqueos.editar'
  );

  if (!permitido) {
    throw new Error(
      'No tenés permisos para editar bloqueos.'
    );
  }

  return actualizarBloqueo(id, { activo });
}

/**
 * Activa o desactiva varios bloqueos a la vez (un bloqueo cargado para varios recursos).
 */
export async function cambiarEstadoBloqueosGrupo(
  ids: number[],
  activo: boolean
) {
  const permitido = await tienePermisoUsuario(
    'bloqueos.editar'
  );

  if (!permitido) {
    throw new Error(
      'No tenés permisos para editar bloqueos.'
    );
  }

  if (!ids.length || ids.length > 1000) {
    throw new Error('Cantidad de bloqueos inválida');
  }

  const supabase = createServerComponentClient({ cookies });

  const { error } = await supabase
    .from('recurso_bloqueo')
    .update({ activo })
    .in('id_bloqueo', ids);

  if (error) {
    throw new Error(
      'No se pudo cambiar el estado de los bloqueos'
    );
  }

  return true;
}

/**
 * Elimina varios bloqueos a la vez (un bloqueo cargado para varios recursos).
 */
export async function eliminarBloqueosGrupo(ids: number[]) {
  const permitido = await tienePermisoUsuario(
    'bloqueos.eliminar'
  );

  if (!permitido) {
    throw new Error(
      'No tenés permisos para eliminar bloqueos.'
    );
  }

  if (!ids.length || ids.length > 1000) {
    throw new Error('Cantidad de bloqueos inválida');
  }

  const supabase = createServerComponentClient({ cookies });

  const { error } = await supabase
    .from('recurso_bloqueo')
    .delete()
    .in('id_bloqueo', ids);

  if (error) {
    throw new Error(
      'No se pudieron eliminar los bloqueos'
    );
  }

  return true;
}

type CamposBloqueo = Omit<
  RecursoBloqueo,
  'id_bloqueo' | 'created_at' | 'id_recurso'
>;

/**
 * Edita un bloqueo cargado para varios recursos: actualiza los datos comunes,
 * agrega los recursos nuevos y quita los que se destildaron.
 * Agregar exige permiso de crear y quitar exige permiso de eliminar.
 */
export async function actualizarBloqueosGrupo(
  ids: number[],
  idsRecursos: number[],
  campos: CamposBloqueo
) {
  if (!(await tienePermisoUsuario('bloqueos.editar'))) {
    throw new Error(
      'No tenés permisos para editar bloqueos.'
    );
  }

  const recursosFinales = Array.from(new Set(idsRecursos));

  if (!ids.length || ids.length > 1000 || !recursosFinales.length) {
    throw new Error('Datos de bloqueo inválidos');
  }

  const fechaOk = (f: string) => /^\d{4}-\d{2}-\d{2}$/.test(f);
  const horaOk = (h: string) => /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(h);

  if (
    !fechaOk(campos.fecha) ||
    !fechaOk(campos.fecha_fin) ||
    campos.fecha_fin < campos.fecha ||
    !horaOk(campos.hora_inicio) ||
    !horaOk(campos.hora_fin) ||
    campos.hora_inicio === campos.hora_fin
  ) {
    throw new Error('Datos de bloqueo inválidos');
  }

  const supabase = createServerComponentClient({ cookies });

  const { data: actuales, error: errorLectura } = await supabase
    .from('recurso_bloqueo')
    .select('id_bloqueo, id_recurso')
    .in('id_bloqueo', ids);

  if (errorLectura || !actuales?.length) {
    throw new Error('No se pudo encontrar el bloqueo');
  }

  const existentes = new Set(actuales.map((a) => a.id_recurso));
  const aAgregar = recursosFinales.filter((r) => !existentes.has(r));
  const aQuitar = actuales.filter((a) => !recursosFinales.includes(a.id_recurso));

  if (aAgregar.length > 0 && !(await tienePermisoUsuario('bloqueos.crear'))) {
    throw new Error('No tenés permisos para crear bloqueos.');
  }

  if (aQuitar.length > 0 && !(await tienePermisoUsuario('bloqueos.eliminar'))) {
    throw new Error('No tenés permisos para eliminar bloqueos.');
  }

  const datos = {
    fecha: campos.fecha,
    fecha_fin: campos.fecha_fin,
    hora_inicio: campos.hora_inicio,
    hora_fin: campos.hora_fin,
    motivo: campos.motivo,
    activo: campos.activo,
  };

  // Primero se agrega y se actualiza; recién al final se quita.
  if (aAgregar.length > 0) {
    const { error } = await supabase
      .from('recurso_bloqueo')
      .insert(aAgregar.map((id_recurso) => ({ id_recurso, ...datos })));

    if (error) {
      throw new Error('No se pudieron agregar los recursos al bloqueo');
    }
  }

  const idsAQuitar = aQuitar.map((a) => a.id_bloqueo);
  const idsAMantener = ids.filter((id) => !idsAQuitar.includes(id));

  if (idsAMantener.length > 0) {
    const { error } = await supabase
      .from('recurso_bloqueo')
      .update(datos)
      .in('id_bloqueo', idsAMantener);

    if (error) {
      throw new Error('No se pudo actualizar el bloqueo');
    }
  }

  if (idsAQuitar.length > 0) {
    const { error } = await supabase
      .from('recurso_bloqueo')
      .delete()
      .in('id_bloqueo', idsAQuitar);

    if (error) {
      throw new Error('No se pudieron quitar los recursos del bloqueo');
    }
  }

  return true;
}
