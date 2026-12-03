'use client';

import { useState } from 'react';
import type {
  AdicionalAdmin,
  AdicionalCategoriaAdmin,
  CategoriaAdmin,
} from '@/types/turnos';
import {
  actualizarAdicional,
  crearAdicional,
  guardarAdicionalCategoria,
} from '@/app/api/turnos/actions';
import { personasCubiertas } from '@/lib/catalogo';
import notifications from '@/lib/notifications';

interface Props {
  categorias: CategoriaAdmin[];
  adicionales: AdicionalAdmin[];
  adicionalesCategoria: AdicionalCategoriaAdmin[];
  puedeEditar: boolean;
  onCambio: () => Promise<void>;
}

interface Borrador {
  id?: number;
  nombre: string;
  descripcion: string;
  precio: string;
  personas: string;
  activo: boolean;
}

const VACIO: Borrador = { nombre: '', descripcion: '', precio: '', personas: '', activo: true };

const formatoPrecio = (n: number) =>
  new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(n);

function FilaDisponibilidad({
  adicional,
  categoria,
  actual,
  puedeEditar,
  onCambio,
}: {
  adicional: AdicionalAdmin;
  categoria: CategoriaAdmin;
  actual?: AdicionalCategoriaAdmin;
  puedeEditar: boolean;
  onCambio: () => Promise<void>;
}) {
  const [disponible, setDisponible] = useState(actual?.disponible ?? false);
  const [maximo, setMaximo] = useState(String(actual?.cantidad_maxima ?? 0));
  const [guardando, setGuardando] = useState(false);

  const cubre = personasCubiertas(Number(maximo) || 0, adicional.personas_por_unidad);
  const excede = cubre !== null && cubre > categoria.capacidad;

  const guardar = async () => {
    setGuardando(true);
    try {
      await guardarAdicionalCategoria({
        id_adicional: adicional.id_adicional,
        id_categoria: categoria.id_categoria,
        disponible,
        cantidad_maxima: Number(maximo),
      });
      notifications.success('Disponibilidad guardada');
      await onCambio();
    } catch (err) {
      notifications.error(err instanceof Error ? err.message : 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <tr>
      <td className="px-4 py-2 text-sm text-gray-900">{categoria.nombre}</td>
      <td className="px-4 py-2">
        <input
          type="checkbox"
          checked={disponible}
          onChange={(e) => setDisponible(e.target.checked)}
          disabled={!puedeEditar}
          aria-label={`${adicional.nombre} disponible en ${categoria.nombre}`}
        />
      </td>
      <td className="px-4 py-2">
        <input
          type="number"
          min={0}
          className="w-24 p-1 border border-gray-300 rounded disabled:bg-gray-50"
          value={maximo}
          onChange={(e) => setMaximo(e.target.value)}
          disabled={!puedeEditar || !disponible}
        />
        {excede && (
          <span className="ml-2 text-xs text-amber-700">
            cubre {cubre} personas (capacidad {categoria.capacidad})
          </span>
        )}
      </td>
      {puedeEditar && (
        <td className="px-4 py-2 text-right">
          <button
            onClick={guardar}
            disabled={guardando}
            className="px-3 py-1 bg-blue-600 text-white text-sm rounded hover:bg-blue-700 disabled:opacity-50"
          >
            Guardar
          </button>
        </td>
      )}
    </tr>
  );
}

export default function AdicionalesTab({
  categorias,
  adicionales,
  adicionalesCategoria,
  puedeEditar,
  onCambio,
}: Props) {
  const [borrador, setBorrador] = useState<Borrador | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const porTurno = categorias.filter((c) => c.modo_reserva === 'TURNO');

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!borrador) return;
    setGuardando(true);
    setError('');
    try {
      const datos = {
        nombre: borrador.nombre,
        descripcion: borrador.descripcion,
        precio: Number(borrador.precio),
        personas_por_unidad: borrador.personas.trim() === '' ? null : Number(borrador.personas),
        activo: borrador.activo,
      };
      if (borrador.id) {
        await actualizarAdicional(borrador.id, datos);
      } else {
        await crearAdicional(datos);
      }
      notifications.success('Adicional guardado');
      setBorrador(null);
      await onCambio();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar el adicional.');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <p className="text-sm text-gray-600">
          Cada adicional tiene un precio por unidad y se habilita por categoría con una cantidad máxima. Si una
          categoría no lo tiene habilitado (por ejemplo, la vajilla en el Salón Grande) no se ofrece ni se puede
          contratar. El importe lo calcula siempre el servidor.
        </p>
        {puedeEditar && !borrador && (
          <button
            onClick={() => setBorrador(VACIO)}
            className="shrink-0 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
          >
            Nuevo adicional
          </button>
        )}
      </div>

      {borrador && (
        <form onSubmit={guardar} className="bg-white rounded-lg shadow p-4 grid gap-4 sm:grid-cols-4 items-end">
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
            Precio por unidad (ARS)
            <input
              type="number"
              min={0}
              step="0.01"
              className="mt-1 w-full p-2 border border-gray-300 rounded"
              value={borrador.precio}
              onChange={(e) => setBorrador({ ...borrador, precio: e.target.value })}
              required
            />
          </label>
          <label className="text-sm text-gray-700">
            Personas por unidad
            <input
              type="number"
              min={1}
              placeholder="Opcional"
              className="mt-1 w-full p-2 border border-gray-300 rounded"
              value={borrador.personas}
              onChange={(e) => setBorrador({ ...borrador, personas: e.target.value })}
            />
          </label>
          <label className="sm:col-span-3 text-sm text-gray-700">
            Descripción
            <input
              className="mt-1 w-full p-2 border border-gray-300 rounded"
              value={borrador.descripcion}
              onChange={(e) => setBorrador({ ...borrador, descripcion: e.target.value })}
            />
          </label>
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={borrador.activo}
              onChange={(e) => setBorrador({ ...borrador, activo: e.target.checked })}
            />
            Activo
          </label>
          {error && <p className="sm:col-span-4 text-sm text-red-600">{error}</p>}
          <div className="sm:col-span-4 flex justify-end gap-3">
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
              {guardando ? 'Guardando...' : 'Guardar adicional'}
            </button>
          </div>
        </form>
      )}

      {adicionales.map((a) => (
        <div key={a.id_adicional} className="bg-white rounded-lg shadow p-5 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-lg font-semibold text-gray-900">
                {a.nombre} <span className="text-xs font-normal text-gray-400">{a.codigo}</span>
                {!a.activo && (
                  <span className="ml-2 px-2 py-0.5 rounded-full bg-gray-100 text-gray-700 text-xs">Inactivo</span>
                )}
              </h3>
              <p className="text-sm text-gray-600">
                {formatoPrecio(a.precio)} por unidad
                {a.personas_por_unidad ? ` · cubre ${a.personas_por_unidad} personas` : ''}
                {a.descripcion ? ` · ${a.descripcion}` : ''}
              </p>
            </div>
            {puedeEditar && (
              <button
                className="text-blue-600 hover:text-blue-900 text-sm"
                onClick={() =>
                  setBorrador({
                    id: a.id_adicional,
                    nombre: a.nombre,
                    descripcion: a.descripcion ?? '',
                    precio: String(a.precio),
                    personas: a.personas_por_unidad ? String(a.personas_por_unidad) : '',
                    activo: a.activo,
                  })
                }
              >
                Editar precio y datos
              </button>
            )}
          </div>

          <table className="min-w-full text-sm">
            <thead className="text-xs uppercase text-gray-500">
              <tr>
                <th className="px-4 py-2 text-left">Categoría</th>
                <th className="px-4 py-2 text-left">Disponible</th>
                <th className="px-4 py-2 text-left">Cantidad máxima</th>
                {puedeEditar && <th />}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {porTurno.map((c) => {
                const actual = adicionalesCategoria.find(
                  (x) => x.id_adicional === a.id_adicional && x.id_categoria === c.id_categoria
                );
                return (
                  <FilaDisponibilidad
                    key={`${a.id_adicional}-${c.id_categoria}-${actual?.disponible}-${actual?.cantidad_maxima}`}
                    adicional={a}
                    categoria={c}
                    actual={actual}
                    puedeEditar={puedeEditar}
                    onCambio={onCambio}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
