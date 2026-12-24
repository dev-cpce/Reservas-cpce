'use client';

import { useCallback, useEffect, useState } from 'react';

import { obtenerAuditoria, obtenerUsuariosAuditoria } from '@/app/api/admin/auditoria/actions';
import { ACCIONES, SECCIONES, camposCambiados, describirRegistro } from '@/lib/auditoria';
import type {
  AccionAuditoria,
  FiltrosAuditoria,
  PaginaAuditoria,
  RegistroAuditoria,
  UsuarioAuditoria,
} from '@/types/auditoria';

const POR_PAGINA = 50;
const FILTROS_INICIALES: FiltrosAuditoria = {
  usuario: null,
  tabla: null,
  accion: null,
  desde: null,
  hasta: null,
  pagina: 0,
};
const VACIA: PaginaAuditoria = { registros: [], nombres: { recursos: {}, clientes: {} }, total: 0 };
const CAMPO = 'mt-1 block rounded-md border border-gray-300 px-3 py-2 text-sm text-black';
const BOTON =
  'rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50';

const formatearFecha = (iso: string) =>
  new Date(iso).toLocaleString('es-AR', { timeZone: 'America/Argentina/Cordoba' });

export default function AuditoriaPanel() {
  const [filtros, setFiltros] = useState<FiltrosAuditoria>(FILTROS_INICIALES);
  const [usuarios, setUsuarios] = useState<UsuarioAuditoria[]>([]);
  const [datos, setDatos] = useState<PaginaAuditoria>(VACIA);
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(true);
  const [seleccionado, setSeleccionado] = useState<RegistroAuditoria | null>(null);

  const cargar = useCallback(async (f: FiltrosAuditoria) => {
    setCargando(true);
    setError('');
    try {
      setDatos(await obtenerAuditoria(f));
    } catch {
      setDatos(VACIA);
      setError('No se pudo consultar la auditoría. Verificá que la migración esté aplicada en Supabase.');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    obtenerUsuariosAuditoria().then(setUsuarios).catch(() => setUsuarios([]));
  }, []);

  useEffect(() => {
    cargar(filtros);
  }, [filtros, cargar]);

  // Cambiar cualquier filtro vuelve a la primera página.
  const filtrar = (cambio: Partial<FiltrosAuditoria>) =>
    setFiltros({ ...filtros, pagina: 0, ...cambio });

  const paginas = Math.max(1, Math.ceil(datos.total / POR_PAGINA));

  return (
    <div className="container mx-auto px-4 py-6">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900">Auditoría</h1>
        <button type="button" onClick={() => cargar(filtros)} disabled={cargando} className={BOTON}>
          Actualizar
        </button>
      </div>

      <div className="mb-4 flex flex-wrap gap-4 rounded-lg bg-white p-4 shadow-md">
        <label className="text-sm text-gray-700">
          Usuario
          <select
            className={CAMPO}
            value={filtros.usuario ?? ''}
            onChange={(e) => filtrar({ usuario: e.target.value || null })}
          >
            <option value="">Todos</option>
            {usuarios.map((u) => (
              <option key={u.usuario_id} value={u.usuario_id}>
                {u.usuario_nombre}
              </option>
            ))}
            <option value="wsp">Asistente WSP</option>
            <option value="sistema">Sistema</option>
          </select>
        </label>

        <label className="text-sm text-gray-700">
          Sección
          <select
            className={CAMPO}
            value={filtros.tabla ?? ''}
            onChange={(e) => filtrar({ tabla: e.target.value || null })}
          >
            <option value="">Todas</option>
            {Object.entries(SECCIONES).map(([valor, etiqueta]) => (
              <option key={valor} value={valor}>
                {etiqueta}
              </option>
            ))}
          </select>
        </label>

        <label className="text-sm text-gray-700">
          Acción
          <select
            className={CAMPO}
            value={filtros.accion ?? ''}
            onChange={(e) => filtrar({ accion: (e.target.value || null) as AccionAuditoria | null })}
          >
            <option value="">Todas</option>
            {Object.entries(ACCIONES).map(([valor, etiqueta]) => (
              <option key={valor} value={valor}>
                {etiqueta}
              </option>
            ))}
          </select>
        </label>

        <label className="text-sm text-gray-700">
          Desde
          <input
            type="date"
            className={CAMPO}
            value={filtros.desde ?? ''}
            onChange={(e) => filtrar({ desde: e.target.value || null })}
          />
        </label>

        <label className="text-sm text-gray-700">
          Hasta
          <input
            type="date"
            className={CAMPO}
            value={filtros.hasta ?? ''}
            onChange={(e) => filtrar({ hasta: e.target.value || null })}
          />
        </label>
      </div>

      {error && (
        <div className="mb-4 border-l-4 border-red-500 bg-red-100 p-4 text-red-700">
          <p>{error}</p>
        </div>
      )}

      <div className="overflow-x-auto rounded-lg bg-white shadow-md">
        <table className="min-w-full divide-y divide-gray-200 text-sm">
          <thead className="bg-gray-50 text-left text-xs font-semibold uppercase text-gray-600">
            <tr>
              <th className="px-4 py-3">Fecha</th>
              <th className="px-4 py-3">Usuario</th>
              <th className="px-4 py-3">Sección</th>
              <th className="px-4 py-3">Qué hizo</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 text-black">
            {(cargando || (!error && datos.registros.length === 0)) && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-gray-600">
                  {cargando ? 'Cargando...' : 'No hay actividad para los filtros seleccionados.'}
                </td>
              </tr>
            )}
            {!cargando &&
              datos.registros.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => setSeleccionado(r)}
                  className="cursor-pointer hover:bg-gray-50"
                >
                  <td className="whitespace-nowrap px-4 py-3">{formatearFecha(r.creado_en)}</td>
                  <td className="whitespace-nowrap px-4 py-3">
                    {r.usuario_nombre}
                    {r.usuario_rol && <span className="ml-2 text-xs text-gray-500">{r.usuario_rol}</span>}
                  </td>
                  <td className="px-4 py-3">{SECCIONES[r.tabla] ?? r.tabla}</td>
                  <td className="px-4 py-3">{describirRegistro(r, datos.nombres)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex items-center justify-between text-sm text-gray-600">
        <span>
          {datos.total} registros · página {filtros.pagina + 1} de {paginas}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            className={BOTON}
            disabled={cargando || filtros.pagina === 0}
            onClick={() => setFiltros({ ...filtros, pagina: filtros.pagina - 1 })}
          >
            Anterior
          </button>
          <button
            type="button"
            className={BOTON}
            disabled={cargando || filtros.pagina + 1 >= paginas}
            onClick={() => setFiltros({ ...filtros, pagina: filtros.pagina + 1 })}
          >
            Siguiente
          </button>
        </div>
      </div>

      {seleccionado && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setSeleccionado(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="max-h-[90vh] w-full max-w-2xl overflow-auto rounded-lg bg-white p-6 text-sm text-black shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">
                  {describirRegistro(seleccionado, datos.nombres)}
                </h2>
                <p className="text-gray-600">
                  {seleccionado.usuario_nombre} · {formatearFecha(seleccionado.creado_en)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSeleccionado(null)}
                className="rounded-md px-3 py-1 text-gray-600 hover:bg-gray-100"
              >
                Cerrar
              </button>
            </div>

            <table className="min-w-full divide-y divide-gray-200">
              <thead className="text-left text-xs font-semibold uppercase text-gray-600">
                <tr>
                  <th className="py-2 pr-4">Campo</th>
                  <th className="py-2 pr-4">Antes</th>
                  <th className="py-2">Después</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {camposCambiados(seleccionado).map((c) => (
                  <tr key={c.campo}>
                    <td className="py-2 pr-4 font-medium">{c.campo}</td>
                    <td className="break-all py-2 pr-4">{c.antes}</td>
                    <td className="break-all py-2">{c.despues}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
