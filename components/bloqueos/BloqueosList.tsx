'use client';

import { Fragment, useMemo, useState } from 'react';
import { RecursoBloqueo, Recurso } from '@/types';
import {
  GrupoBloqueo,
  TIPOS_ESPACIO,
  TipoEspacio,
  agruparBloqueos,
  esPasado,
  esTodoElDia,
  filtrarGrupos,
  tipoDe,
} from '@/lib/bloqueos-agrupados';
import {
  PencilIcon,
  TrashIcon,
  CheckCircleIcon,
  XCircleIcon,
  ChevronRightIcon,
  ChevronDownIcon
} from '@heroicons/react/24/outline';

interface BloqueosListProps {
  bloqueos: RecursoBloqueo[];
  recursos: Recurso[];
  onEdit: (grupo: GrupoBloqueo) => void;
  onDelete: (ids: number[]) => void;
  onChangeStatus: (
    ids: number[],
    activo: boolean
  ) => void;
  puedeEditar: boolean;
  puedeEliminar: boolean;
}

const hoyLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const formatearFecha = (f: string) => {
  const [a, m, d] = f.split('-');
  return a && m && d ? `${d}/${m}/${a}` : f;
};

const hhmm = (h: string) => h?.substring(0, 5) || '';

const claseBoton = (activo: boolean) =>
  `px-3 py-1 text-sm rounded-md border transition-colors ${
    activo
      ? 'bg-blue-600 border-blue-600 text-white'
      : 'bg-white border-gray-300 text-gray-700 hover:bg-blue-50 hover:border-blue-500'
  }`;

export default function BloqueosList({
  bloqueos,
  recursos,
  onEdit,
  onDelete,
  onChangeStatus,
  puedeEditar,
  puedeEliminar
}: BloqueosListProps) {
  const [grupoAEliminar, setGrupoAEliminar] = useState<GrupoBloqueo | null>(null);
  const [pasados, setPasados] = useState(false);
  const [espacio, setEspacio] = useState<TipoEspacio | 'todos'>('todos');
  const [expandidos, setExpandidos] = useState<string[]>([]);

  const hoy = hoyLocal();
  const grupos = useMemo(() => agruparBloqueos(bloqueos, recursos), [bloqueos, recursos]);
  const visibles = filtrarGrupos(grupos, { hoy, pasados, espacio });

  const cantidadPasados = grupos.filter((g) => esPasado(g, hoy)).length;
  const cantidadVigentes = grupos.length - cantidadPasados;

  // Solo se ofrecen los espacios que existen en la lista de recursos.
  const tiposPresentes = TIPOS_ESPACIO.filter((t) => recursos.some((r) => tipoDe(r.tipo_recurso) === t.valor));

  const alternarExpandido = (clave: string) =>
    setExpandidos((prev) => (prev.includes(clave) ? prev.filter((c) => c !== clave) : [...prev, clave]));

  const horario = (g: GrupoBloqueo) =>
    esTodoElDia(g.hora_inicio, g.hora_fin) ? 'Todo el día' : `${hhmm(g.hora_inicio)} – ${hhmm(g.hora_fin)}`;

  const ConfirmDeleteDialog = ({ grupo }: { grupo: GrupoBloqueo }) => (
    <div className="fixed inset-0 z-10 flex items-center justify-center bg-black bg-opacity-50">
      <div className="bg-white p-6 rounded-lg max-w-md w-full">
        <h3 className="text-lg font-medium mb-4">
          Confirmar eliminación
        </h3>

        <p className="text-gray-600 mb-6">
          ¿Estás seguro de que deseas eliminar el bloqueo de{' '}
          <span className="font-semibold">{grupo.etiqueta}</span>
          {grupo.ids.length > 1 ? ` (${grupo.ids.length} recursos)` : ''}? Esta acción no se puede deshacer.
        </p>

        <div className="flex justify-end space-x-3">
          <button
            onClick={() => setGrupoAEliminar(null)}
            className="px-4 py-2 border border-gray-300 rounded hover:bg-gray-100"
          >
            Cancelar
          </button>

          <button
            onClick={() => {
              onDelete(grupo.ids);
              setGrupoAEliminar(null);
            }}
            className="px-4 py-2 bg-red-600 text-white rounded hover:bg-red-700"
          >
            Eliminar
          </button>
        </div>
      </div>
    </div>
  );

  if (bloqueos.length === 0) {
    return (
      <div className="text-center py-10 bg-white rounded-lg shadow">
        <p className="text-gray-600">
          No hay bloqueos registrados. Agrega un
          bloqueo para comenzar.
        </p>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-lg shadow">
      <div className="p-4 border-b border-gray-200 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-16 text-sm text-gray-700">Ver:</span>
          <button type="button" aria-pressed={!pasados} onClick={() => setPasados(false)} className={claseBoton(!pasados)}>
            Vigentes y próximos ({cantidadVigentes})
          </button>
          <button type="button" aria-pressed={pasados} onClick={() => setPasados(true)} className={claseBoton(pasados)}>
            Pasados ({cantidadPasados})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="w-16 text-sm text-gray-700">Espacio:</span>
          <button type="button" aria-pressed={espacio === 'todos'} onClick={() => setEspacio('todos')} className={claseBoton(espacio === 'todos')}>
            Todos
          </button>
          {tiposPresentes.map((t) => (
            <button
              key={t.valor}
              type="button"
              aria-pressed={espacio === t.valor}
              onClick={() => setEspacio(t.valor)}
              className={claseBoton(espacio === t.valor)}
            >
              {t.etiqueta}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200">
          <thead className="bg-gray-50">
            <tr>
              {['Fecha', 'Horario', 'Recursos', 'Motivo', 'Estado'].map((titulo) => (
                <th
                  key={titulo}
                  scope="col"
                  className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider"
                >
                  {titulo}
                </th>
              ))}
              <th
                scope="col"
                className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider"
              >
                Acciones
              </th>
            </tr>
          </thead>

          <tbody className="bg-white divide-y divide-gray-200">
            {visibles.length === 0 && (
              <tr>
                <td colSpan={6} className="px-6 py-6 text-center text-sm text-gray-500">
                  {pasados ? 'No hay bloqueos pasados' : 'No hay bloqueos vigentes ni próximos'}
                  {espacio !== 'todos' ? ' para ese espacio.' : '.'}
                </td>
              </tr>
            )}

            {visibles.map((g) => {
              const abierto = expandidos.includes(g.clave);
              const varios = g.nombresRecursos.length > 1;

              return (
                <Fragment key={g.clave}>
                  <tr className={g.activo ? '' : 'bg-gray-50 text-gray-400'}>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                      {g.fecha_fin !== g.fecha
                        ? `${formatearFecha(g.fecha)} al ${formatearFecha(g.fecha_fin)}`
                        : formatearFecha(g.fecha)}
                    </td>

                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                      {horario(g)}
                    </td>

                    <td className="px-6 py-4 text-sm text-gray-900">
                      {varios ? (
                        <button
                          type="button"
                          aria-expanded={abierto}
                          onClick={() => alternarExpandido(g.clave)}
                          className="inline-flex items-center gap-1 text-left hover:text-blue-700"
                          title={abierto ? 'Ocultar recursos' : 'Ver recursos'}
                        >
                          {abierto ? <ChevronDownIcon className="h-4 w-4 shrink-0" /> : <ChevronRightIcon className="h-4 w-4 shrink-0" />}
                          {g.etiqueta}
                        </button>
                      ) : (
                        g.etiqueta
                      )}
                    </td>

                    <td className="px-6 py-4 text-sm text-gray-500">
                      {g.motivo || '-'}
                    </td>

                    <td className="px-6 py-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                          g.activo
                            ? 'bg-green-100 text-green-800'
                            : 'bg-gray-100 text-gray-800'
                        }`}
                      >
                        <span className="mr-1">
                          {g.activo ? (
                            <CheckCircleIcon className="h-4 w-4" />
                          ) : (
                            <XCircleIcon className="h-4 w-4" />
                          )}
                        </span>
                        {g.activo ? 'Activo' : 'Inactivo'}
                      </span>
                    </td>

                    <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                      <div className="flex justify-end space-x-3">
                        {/* Activar/desactivar */}
                        {puedeEditar && (
                          <button
                            onClick={() => onChangeStatus(g.ids, !g.activo)}
                            className="text-gray-600 hover:text-gray-900"
                            title={g.activo ? 'Desactivar bloqueo' : 'Activar bloqueo'}
                          >
                            {g.activo ? (
                              <XCircleIcon className="h-5 w-5" />
                            ) : (
                              <CheckCircleIcon className="h-5 w-5" />
                            )}
                          </button>
                        )}

                        {/* Editar */}
                        {puedeEditar && (
                          <button
                            onClick={() => onEdit(g)}
                            className="text-blue-600 hover:text-blue-900"
                            title="Editar bloqueo"
                          >
                            <PencilIcon className="h-5 w-5" />
                          </button>
                        )}

                        {/* Eliminar */}
                        {puedeEliminar && (
                          <button
                            onClick={() => setGrupoAEliminar(g)}
                            className="text-red-600 hover:text-red-900"
                            title="Eliminar bloqueo"
                          >
                            <TrashIcon className="h-5 w-5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>

                  {varios && abierto && (
                    <tr className="bg-blue-50">
                      <td colSpan={6} className="px-6 py-3 text-sm text-gray-700">
                        <span className="font-medium">Recursos bloqueados ({g.nombresRecursos.length}): </span>
                        {g.nombresRecursos.join(', ')}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {grupoAEliminar && puedeEliminar && (
        <ConfirmDeleteDialog grupo={grupoAEliminar} />
      )}
    </div>
  );
}
