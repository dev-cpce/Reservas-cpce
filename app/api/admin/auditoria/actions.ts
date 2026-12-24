'use server';

import { cookies } from 'next/headers';
import { createServerComponentClient } from '@supabase/auth-helpers-nextjs';

import { requerirAdmin } from '@/lib/auth/requerirAdmin';
import { ACCIONES, SECCIONES } from '@/lib/auditoria';
import type {
  FiltrosAuditoria,
  PaginaAuditoria,
  RegistroAuditoria,
  UsuarioAuditoria,
} from '@/types/auditoria';

const POR_PAGINA = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

// Cliente con la sesión del usuario: la política RLS de `auditoria` es la segunda barrera.
function crearClienteSesion() {
  const cookieStore = cookies();
  return createServerComponentClient({ cookies: () => cookieStore });
}

export async function obtenerUsuariosAuditoria(): Promise<UsuarioAuditoria[]> {
  await requerirAdmin();
  const { data, error } = await crearClienteSesion().rpc('auditoria_usuarios');

  if (error) {
    console.error('[AUDITORIA] Error consultando usuarios:', error.message);
    return [];
  }

  return ((data ?? []) as UsuarioAuditoria[]).sort((a, b) =>
    a.usuario_nombre.localeCompare(b.usuario_nombre, 'es')
  );
}

export async function obtenerAuditoria(filtros: FiltrosAuditoria): Promise<PaginaAuditoria> {
  await requerirAdmin();
  const supabase = crearClienteSesion();
  const pagina = Number.isInteger(filtros.pagina) && filtros.pagina > 0 ? filtros.pagina : 0;

  let query = supabase
    .from('auditoria')
    .select('*', { count: 'exact' })
    .order('id', { ascending: false })
    .range(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA - 1);

  const { usuario, tabla, accion, desde, hasta } = filtros;
  if (usuario === 'wsp' || usuario === 'sistema') query = query.eq('origen', usuario);
  else if (usuario && UUID.test(usuario)) query = query.eq('usuario_id', usuario);
  if (tabla && tabla in SECCIONES) query = query.eq('tabla', tabla);
  if (accion && accion in ACCIONES) query = query.eq('accion', accion);
  // Días de Argentina (UTC-3, sin horario de verano).
  if (desde && FECHA.test(desde)) query = query.gte('creado_en', `${desde}T00:00:00-03:00`);
  if (hasta && FECHA.test(hasta)) query = query.lte('creado_en', `${hasta}T23:59:59.999-03:00`);

  const { data, error, count } = await query;

  if (error) {
    console.error('[AUDITORIA] Error consultando:', error.message);
    throw new Error('No se pudo consultar la auditoría');
  }

  const registros = (data ?? []) as RegistroAuditoria[];

  // Nombres actuales de recursos y clientes citados en esta página.
  const ids = (columna: string) =>
    Array.from(
      new Set(
        registros
          .map((r) => (r.datos_despues ?? r.datos_antes)?.[columna])
          .filter((v): v is number => typeof v === 'number')
      )
    );

  const [recursos, clientes] = await Promise.all([
    supabase.from('recurso').select('id_recurso, nombre').in('id_recurso', ids('id_recurso')),
    supabase.from('cliente').select('id_cliente, nombre, apellido').in('id_cliente', ids('id_cliente')),
  ]);

  return {
    registros,
    total: count ?? 0,
    nombres: {
      recursos: Object.fromEntries((recursos.data ?? []).map((r) => [String(r.id_recurso), r.nombre])),
      clientes: Object.fromEntries(
        (clientes.data ?? []).map((c) => [
          String(c.id_cliente),
          [c.nombre, c.apellido].filter(Boolean).join(' '),
        ])
      ),
    },
  };
}
