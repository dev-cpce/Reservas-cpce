'use client';

import { useState } from 'react';
import type { TurnoAdmin } from '@/types/turnos';
import { duracionTurnoMinutos } from '@/lib/catalogo';
import { crearTurno, actualizarTurno, cambiarEstadoTurno } from '@/app/api/turnos/actions';
import notifications from '@/lib/notifications';

interface Props {
  turnos: TurnoAdmin[];
  puedeEditar: boolean;
  onCambio: () => Promise<void>;
}

interface Borrador {
  id?: number;
  nombre: string;
  hora_inicio: string;
  hora_fin: string;
  orden: string;
}

const VACIO: Borrador = { nombre: '', hora_inicio: '10:00', hora_fin: '19:00', orden: '0' };

function textoDuracion(inicio: string, fin: string) {
  const min = duracionTurnoMinutos(inicio, fin);
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export default function TurnosTab({ turnos, puedeEditar, onCambio }: Props) {
  const [borrador, setBorrador] = useState<Borrador | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!borrador) return;
    setGuardando(true);
    setError('');
    try {
      const datos = {
        nombre: borrador.nombre,
        hora_inicio: borrador.hora_inicio,
        hora_fin: borrador.hora_fin,
        orden: Number(borrador.orden || 0),
      };
      if (borrador.id) {
        await actualizarTurno(borrador.id, datos);
      } else {
        await crearTurno(datos);
      }
      notifications.success('Turno guardado');
      setBorrador(null);
      await onCambio();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar el turno.');
    } finally {
      setGuardando(false);
    }
  };

  const alternar = async (t: TurnoAdmin) => {
    try {
      await cambiarEstadoTurno(t.id_turno, !t.activo);
      await onCambio();
    } catch (err) {
      notifications.error(err instanceof Error ? err.message : 'No se pudo cambiar el estado.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <p className="text-sm text-gray-600">
          Los turnos son <strong>compartidos</strong> por el Salón Grande, el Salón Chico y los quinchos. Un turno cuyo
          fin es menor o igual al inicio termina al día siguiente. Los cambios solo afectan reservas nuevas.
        </p>
        {puedeEditar && !borrador && (
          <button
            onClick={() => setBorrador(VACIO)}
            className="shrink-0 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
          >
            Nuevo turno
          </button>
        )}
      </div>

      {borrador && (
        <form onSubmit={guardar} className="bg-white rounded-lg shadow p-4 grid gap-4 sm:grid-cols-5 items-end">
          <label className="sm:col-span-2 text-sm text-gray-700">
            Nombre
            <input
              className="mt-1 w-full p-2 border border-gray-300 rounded"
              value={borrador.nombre}
              onChange={(e) => setBorrador({ ...borrador, nombre: e.target.value })}
              required
            />
          </label>
          <label className="text-sm text-gray-700">
            Inicio
            <input
              type="time"
              className="mt-1 w-full p-2 border border-gray-300 rounded"
              value={borrador.hora_inicio}
              onChange={(e) => setBorrador({ ...borrador, hora_inicio: e.target.value })}
              required
            />
          </label>
          <label className="text-sm text-gray-700">
            Fin
            <input
              type="time"
              className="mt-1 w-full p-2 border border-gray-300 rounded"
              value={borrador.hora_fin}
              onChange={(e) => setBorrador({ ...borrador, hora_fin: e.target.value })}
              required
            />
          </label>
          <label className="text-sm text-gray-700">
            Orden
            <input
              type="number"
              min={0}
              max={999}
              className="mt-1 w-full p-2 border border-gray-300 rounded"
              value={borrador.orden}
              onChange={(e) => setBorrador({ ...borrador, orden: e.target.value })}
            />
          </label>
          {error && <p className="sm:col-span-5 text-sm text-red-600">{error}</p>}
          <div className="sm:col-span-5 flex justify-end gap-3">
            <button
              type="button"
              onClick={() => {
                setBorrador(null);
                setError('');
              }}
              className="px-4 py-2 border border-gray-300 rounded text-gray-700 hover:bg-gray-100"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={guardando}
              className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
            >
              {guardando ? 'Guardando...' : 'Guardar turno'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white rounded-lg shadow overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200 text-sm">
          <thead className="bg-gray-50 text-xs uppercase text-gray-500">
            <tr>
              <th className="px-6 py-3 text-left">Turno</th>
              <th className="px-6 py-3 text-left">Horario</th>
              <th className="px-6 py-3 text-left">Duración</th>
              <th className="px-6 py-3 text-left">Estado</th>
              {puedeEditar && <th className="px-6 py-3 text-right">Acciones</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            {turnos.map((t) => (
              <tr key={t.id_turno}>
                <td className="px-6 py-3 font-medium text-gray-900">
                  {t.nombre} <span className="text-xs text-gray-400">({t.codigo})</span>
                </td>
                <td className="px-6 py-3 text-gray-700">
                  {t.hora_inicio} – {t.hora_fin}
                  {t.fin_dia_siguiente && <span className="ml-2 text-xs text-indigo-600">(día siguiente)</span>}
                </td>
                <td className="px-6 py-3 text-gray-700">{textoDuracion(t.hora_inicio, t.hora_fin)}</td>
                <td className="px-6 py-3">
                  <span
                    className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                      t.activo ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-700'
                    }`}
                  >
                    {t.activo ? 'Activo' : 'Inactivo'}
                  </span>
                </td>
                {puedeEditar && (
                  <td className="px-6 py-3 text-right space-x-4">
                    <button
                      className="text-blue-600 hover:text-blue-900"
                      onClick={() =>
                        setBorrador({
                          id: t.id_turno,
                          nombre: t.nombre,
                          hora_inicio: t.hora_inicio,
                          hora_fin: t.hora_fin,
                          orden: String(t.orden),
                        })
                      }
                    >
                      Editar
                    </button>
                    <button className="text-gray-600 hover:text-gray-900" onClick={() => alternar(t)}>
                      {t.activo ? 'Desactivar' : 'Activar'}
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
