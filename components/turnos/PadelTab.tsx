'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import type { TarifasPadelAdmin } from '@/types/turnos';
import { obtenerTarifasPadel, guardarTarifasPadel } from '@/app/api/turnos/actions';
import { DURACIONES_PADEL, TIPOS_CLIENTE, claveCelda, type CambioTarifa, type TipoCliente } from '@/lib/tarifas-padel';
import notifications from '@/lib/notifications';

interface Props {
  puedeEditar: boolean;
}

const plata = (v: number) => `$${v.toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;

const COLUMNAS = TIPOS_CLIENTE.flatMap((t) =>
  DURACIONES_PADEL.map((d) => ({ clave: claveCelda(t.valor, d), tipo: t.valor as TipoCliente, duracion: d as number, titulo: `${t.etiqueta} · ${d} min` }))
);

const CLASE_INPUT =
  'w-28 p-1.5 bg-white border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50';

export default function PadelTab({ puedeEditar }: Props) {
  const [datos, setDatos] = useState<TarifasPadelAdmin | null>(null);
  const [error, setError] = useState('');
  const [editando, setEditando] = useState<number | null>(null);
  const [valores, setValores] = useState<Record<string, string>>({});
  const [todas, setTodas] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    try {
      setDatos(await obtenerTarifasPadel());
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudieron cargar las tarifas de Pádel.');
    }
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  // Convierte los campos completados en cambios; los vacíos se dejan como están.
  const armarCambios = (idsRecurso: number[], campos: Record<string, string>): CambioTarifa[] | null => {
    const cambios: CambioTarifa[] = [];
    for (const columna of COLUMNAS) {
      const texto = (campos[columna.clave] ?? '').trim();
      if (texto === '') continue;
      const precio = Number(texto.replace(',', '.'));
      if (!Number.isFinite(precio) || precio <= 0) {
        notifications.error(`El precio de "${columna.titulo}" debe ser un número mayor a 0.`);
        return null;
      }
      for (const id of idsRecurso) {
        cambios.push({ id_recurso: id, tipo_cliente: columna.tipo, duracion_minutos: columna.duracion, precio });
      }
    }
    if (cambios.length === 0) {
      notifications.error('Completá al menos un precio.');
      return null;
    }
    return cambios;
  };

  const guardar = async (cambios: CambioTarifa[]) => {
    setGuardando(true);
    try {
      const resultado = await guardarTarifasPadel(cambios);
      if (!resultado.ok) {
        notifications.error(resultado.message);
        return false;
      }
      notifications.success(
        resultado.actualizadas + resultado.creadas === 0
          ? 'No había cambios: los precios ya eran esos.'
          : `Tarifas guardadas (${resultado.actualizadas + resultado.creadas}). Valen para las reservas nuevas.`
      );
      await cargar();
      return true;
    } finally {
      setGuardando(false);
    }
  };

  const empezarEdicion = (idRecurso: number) => {
    const cancha = datos?.canchas.find((c) => c.id_recurso === idRecurso);
    if (!cancha) return;
    setValores(Object.fromEntries(COLUMNAS.map((c) => [c.clave, cancha.precios[c.clave] == null ? '' : String(cancha.precios[c.clave])])));
    setEditando(idRecurso);
  };

  const guardarFila = async (idRecurso: number) => {
    const cambios = armarCambios([idRecurso], valores);
    if (cambios && (await guardar(cambios))) setEditando(null);
  };

  const aplicarATodas = async () => {
    if (!datos) return;
    const cambios = armarCambios(datos.canchas.map((c) => c.id_recurso), todas);
    if (!cambios) return;

    const detalle = COLUMNAS.filter((c) => (todas[c.clave] ?? '').trim() !== '')
      .map((c) => `${c.titulo}: ${plata(Number(todas[c.clave].replace(',', '.')))}`)
      .join('\n');
    if (!window.confirm(`Se cambiará el precio en las ${datos.canchas.length} canchas:\n\n${detalle}\n\nValen para las reservas nuevas. ¿Continuar?`)) return;

    if (await guardar(cambios)) setTodas({});
  };

  if (error) {
    return <div className="p-4 bg-red-100 border-l-4 border-red-500 text-red-700">{error}</div>;
  }

  if (!datos) {
    return (
      <div className="flex justify-center py-12">
        <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-blue-500"></div>
      </div>
    );
  }

  // Si todas las canchas tienen el mismo precio en una columna, se muestra como referencia.
  const comun = (clave: string) => {
    const precios = datos.canchas.map((c) => c.precios[clave]);
    return precios.length > 0 && precios.every((p) => p != null && p === precios[0]) ? (precios[0] as number) : null;
  };

  return (
    <div className="space-y-5">
      <div className="bg-blue-50 border border-blue-200 text-blue-900 text-sm rounded-lg p-4 space-y-1">
        <p>Precio de cada cancha según el tipo de cliente y la duración del turno.</p>
        <p>
          Los cambios valen para las reservas <strong>nuevas</strong>: las ya creadas conservan el precio con que se hicieron.
          Los descuentos y vouchers se calculan sobre estos precios.
        </p>
      </div>

      {datos.futuras > 0 && (
        <div className="bg-amber-50 border border-amber-300 text-amber-900 text-sm rounded-lg p-4">
          Hay {datos.futuras} {datos.futuras === 1 ? 'tarifa programada' : 'tarifas programadas'} con fecha de inicio futura.
          Esta pantalla no las modifica: al llegar esa fecha pasan a regir por sobre los precios de acá.
        </div>
      )}

      {datos.canchas.length === 0 ? (
        <div className="text-center py-10 bg-white rounded-lg shadow text-gray-600">No hay canchas de Pádel activas.</div>
      ) : (
        <>
          {puedeEditar && (
            <div className="bg-white rounded-lg shadow p-5 space-y-3">
              <h3 className="text-base font-semibold text-gray-900">Cambiar el precio de todas las canchas</h3>
              <p className="text-sm text-gray-600">Completá solo los precios que quieras cambiar; los vacíos no se tocan.</p>
              <div className="flex flex-wrap items-end gap-4">
                {COLUMNAS.map((c) => (
                  <label key={c.clave} className="text-sm text-gray-700">
                    {c.titulo}
                    <input
                      type="number"
                      min={1}
                      step="0.01"
                      inputMode="decimal"
                      className={`mt-1 block ${CLASE_INPUT}`}
                      placeholder={comun(c.clave) != null ? plata(comun(c.clave) as number) : 'Varía'}
                      value={todas[c.clave] ?? ''}
                      onChange={(e) => setTodas((prev) => ({ ...prev, [c.clave]: e.target.value }))}
                      disabled={guardando}
                    />
                  </label>
                ))}
                <button
                  type="button"
                  onClick={aplicarATodas}
                  disabled={guardando}
                  className="px-4 py-2 bg-blue-600 text-white text-sm rounded hover:bg-blue-700 disabled:opacity-50"
                >
                  Aplicar a todas las canchas
                </button>
              </div>
            </div>
          )}

          <div className="overflow-x-auto bg-white rounded-lg shadow">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Cancha</th>
                  {COLUMNAS.map((c) => (
                    <th key={c.clave} scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      {c.titulo}
                    </th>
                  ))}
                  {puedeEditar && <th scope="col" className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Acciones</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {datos.canchas.map((cancha) => {
                  const enEdicion = editando === cancha.id_recurso;
                  return (
                    <Fragment key={cancha.id_recurso}>
                      <tr className={enEdicion ? 'bg-blue-50' : 'hover:bg-gray-50'}>
                        <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">{cancha.nombre}</td>
                        {COLUMNAS.map((c) => (
                          <td key={c.clave} className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                            {enEdicion ? (
                              <input
                                type="number"
                                min={1}
                                step="0.01"
                                inputMode="decimal"
                                aria-label={`${cancha.nombre} ${c.titulo}`}
                                className={CLASE_INPUT}
                                value={valores[c.clave] ?? ''}
                                onChange={(e) => setValores((prev) => ({ ...prev, [c.clave]: e.target.value }))}
                                disabled={guardando}
                              />
                            ) : cancha.precios[c.clave] != null ? (
                              plata(cancha.precios[c.clave] as number)
                            ) : (
                              <span className="text-gray-400">Sin tarifa</span>
                            )}
                          </td>
                        ))}
                        {puedeEditar && (
                          <td className="px-6 py-4 whitespace-nowrap text-right text-sm">
                            {enEdicion ? (
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditando(null)}
                                  disabled={guardando}
                                  className="px-3 py-1 border border-gray-300 rounded text-gray-700 hover:bg-gray-100 disabled:opacity-50"
                                >
                                  Cancelar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => guardarFila(cancha.id_recurso)}
                                  disabled={guardando}
                                  className="px-3 py-1 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
                                >
                                  {guardando ? 'Guardando...' : 'Guardar'}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => empezarEdicion(cancha.id_recurso)}
                                disabled={guardando || editando !== null}
                                className="text-blue-600 hover:text-blue-900 disabled:opacity-40"
                              >
                                Editar precios
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
