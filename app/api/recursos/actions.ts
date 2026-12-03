'use server';

import { createServerComponentClient } from '@supabase/auth-helpers-nextjs';
import { cookies } from 'next/headers';
import { Recurso } from '@/types';
import { tienePermisoUsuario } from '@/lib/auth/tienePermisoUsuario';

/**
 * Obtiene todos los recursos de la base de datos
 * (incluye inactivos y en mantenimiento).
 */
export async function obtenerRecursos() {
  const permitido = await tienePermisoUsuario('recursos.ver');

  if (!permitido) {
    throw new Error(
      'No tenés permisos para ver los recursos.'
    );
  }

  const supabase = createServerComponentClient({ cookies });

  const { data, error } = await supabase
    .from('recurso')
    .select('*')
    .order('id_recurso', { ascending: true });

  if (error) {
    throw new Error(
      'No se pudieron cargar los recursos'
    );
  }

  return data || [];
}

/**
 * Obtiene un recurso por su ID.
 */
export async function obtenerCategoriasRecurso() {
  const permitido = await tienePermisoUsuario('recursos.ver');

  if (!permitido) {
    throw new Error(
      'No tenés permisos para ver los recursos.'
    );
  }

  const supabase = createServerComponentClient({ cookies });

  const { data, error } = await supabase
    .from('recurso_categoria')
    .select('id_categoria, codigo, nombre')
    .order('id_categoria', { ascending: true });

  if (error) {
    throw new Error(
      'No se pudieron cargar las categorías'
    );
  }

  return (data || []) as { id_categoria: number; codigo: string; nombre: string }[];
}

export async function obtenerRecursoPorId(id: number) {
  const permitido = await tienePermisoUsuario('recursos.ver');

  if (!permitido) {
    throw new Error(
      'No tenés permisos para ver los recursos.'
    );
  }

  const supabase = createServerComponentClient({ cookies });

  const { data, error } = await supabase
    .from('recurso')
    .select('*')
    .eq('id_recurso', id)
    .single();

  if (error) {
    throw new Error(
      'No se pudo encontrar el recurso'
    );
  }

  return data;
}

/**
 * Crea un nuevo recurso.
 */
export async function crearRecurso(
  recurso: Omit<
    Recurso,
    'id_recurso' | 'created_at' | 'updated_at'
  >
) {
  const permitido = await tienePermisoUsuario(
    'recursos.crear'
  );

  if (!permitido) {
    throw new Error(
      'No tenés permisos para crear recursos.'
    );
  }

  const supabase = createServerComponentClient({ cookies });

  const { data, error } = await supabase
    .from('recurso')
    .insert([recurso])
    .select();

  if (error) {
    throw new Error(
      'No se pudo crear el recurso'
    );
  }

  return data?.[0];
}

/**
 * Actualiza un recurso existente.
 */
export async function actualizarRecurso(
  id: number,
  recurso: Partial<
    Omit<
      Recurso,
      'id_recurso' | 'created_at' | 'updated_at'
    >
  >
) {
  const permitido = await tienePermisoUsuario(
    'recursos.editar'
  );

  if (!permitido) {
    throw new Error(
      'No tenés permisos para editar recursos.'
    );
  }

  const supabase = createServerComponentClient({ cookies });

  // Una unidad con reservas no puede cambiar de categoría: alteraría las reglas
  // (turnos, exclusividad diaria, tarifas) con las que fueron creadas.
  if (recurso.id_categoria !== undefined) {
    const { data: actual } = await supabase
      .from('recurso')
      .select('id_categoria')
      .eq('id_recurso', id)
      .maybeSingle();

    if (actual && (actual.id_categoria ?? null) !== (recurso.id_categoria ?? null)) {
      const { count } = await supabase
        .from('reserva')
        .select('id_reserva', { count: 'exact', head: true })
        .eq('id_recurso', id);

      if ((count ?? 0) > 0) {
        throw new Error(
          'No se puede cambiar la categoría de un recurso que ya tiene reservas.'
        );
      }
    }
  }

  const { data, error } = await supabase
    .from('recurso')
    .update(recurso)
    .eq('id_recurso', id)
    .select();

  if (error) {
    throw new Error(
      'No se pudo actualizar el recurso'
    );
  }

  return data?.[0];
}

/**
 * Elimina un recurso por su ID.
 */
export async function eliminarRecurso(id: number) {
  const permitido = await tienePermisoUsuario(
    'recursos.eliminar'
  );

  if (!permitido) {
    throw new Error(
      'No tenés permisos para eliminar recursos.'
    );
  }

  const supabase = createServerComponentClient({ cookies });

  const { error } = await supabase
    .from('recurso')
    .delete()
    .eq('id_recurso', id);

  if (error) {
    throw new Error(
      'No se pudo eliminar el recurso'
    );
  }

  return true;
}

/**
 * Activa o desactiva un recurso.
 */
export async function cambiarEstadoRecurso(
  id: number,
  activo: boolean
) {
  const permitido = await tienePermisoUsuario(
    'recursos.editar'
  );

  if (!permitido) {
    throw new Error(
      'No tenés permisos para editar recursos.'
    );
  }

  return actualizarRecurso(id, { activo });
}