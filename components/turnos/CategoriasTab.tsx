'use client';

import { useState } from 'react';
import type { CategoriaAdmin, TarifaCategoriaAdmin } from '@/types/turnos';
import { actualizarCategoria, guardarTarifaCategoria, quitarTarifaCategoria } from '@/app/api/turnos/actions';
import notifications from '@/lib/notifications';

interface Props {
  categorias: CategoriaAdmin[];
  tarifas: TarifaCategoriaAdmin[];
  puedeEditar: boolean;
  onCambio: () => Promise<void>;
}

const TIPOS = [
  { valor: 'SOCIO', etiqueta: 'Socios' },
  { valor: 'NO_SOCIO', etiqueta: 'No socios' },
] as const;

function TarjetaCategoria({
  categoria,
  tarifas,
  puedeEditar,
  onCambio,
}: {
  categoria: CategoriaAdmin;
  tarifas: TarifaCategoriaAdmin[];
  puedeEditar: boolean;
  onCambio: () => Promise<void>;
}) {
  const [nombre, setNombre] = useState(categoria.nombre);
  const [capacidad, setCapacidad] = useState(String(categoria.capacidad));
  const [acceso, setAcceso] = useState(categoria.acceso);
  const [activo, setActivo] = useState(categoria.activo);
  const [montoSena, setMontoSena] = useState(categoria.monto_sena == null ? '' : String(categoria.monto_sena));
  const [precios, setPrecios] = useState<Record<string, string>>(() => {
    const inicial: Record<string, string> = {};
    for (const t of tarifas) inicial[t.tipo_cliente] = String(t.precio);
    return inicial;
  });
  const [guardando, setGuardando] = useState(false);

  const guardarCategoria = async () => {
    setGuardando(true);
    try {
      await actualizarCategoria(categoria.id_categoria, {
        nombre,
        capacidad: Number(capacidad),
        acceso,
        activo,
        monto_sena: montoSena.trim() === '' ? null : Number(montoSena),
      });
      notifications.success('Categoría actualizada');
      await onCambio();
    } catch (err) {
      notifications.error(err instanceof Error ? err.message : 'No se pudo guardar la categoría.');
    } finally {
      setGuardando(false);
    }
  };

  const guardarPrecio = async (tipo: 'SOCIO' | 'NO_SOCIO') => {
    try {
      await guardarTarifaCategoria({
        id_categoria: categoria.id_categoria,
        tipo_cliente: tipo,
        precio: Number(precios[tipo]),
      });
      notifications.success('Tarifa guardada');
      await onCambio();
    } catch (err) {
      notifications.error(err instanceof Error ? err.message : 'No se pudo guardar la tarifa.');
    }
  };

  const quitarPrecio = async (tipo: 'SOCIO' | 'NO_SOCIO') => {
    try {
      await quitarTarifaCategoria(categoria.id_categoria, tipo);
      setPrecios((p) => {
        const copia = { ...p };
        delete copia[tipo];
        return copia;
      });
      notifications.success('Tarifa quitada');
      await onCambio();
    } catch (err) {
      notifications.error(err instanceof Error ? err.message : 'No se pudo quitar la tarifa.');
    }
  };

  const tieneTarifa = (tipo: string) => tarifas.some((t) => t.tipo_cliente === tipo);

  return (
    <div className="bg-white rounded-lg shadow p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold text-gray-900">
          {categoria.nombre}{' '}
          <span className="text-xs font-normal text-gray-400">
            {categoria.codigo} · {categoria.unidades} {categoria.unidades === 1 ? 'unidad' : 'unidades'}
          </span>
        </h3>
        <div className="flex gap-2 text-xs">
          {categoria.una_reserva_diaria && (
            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">1 reserva diaria por unidad</span>
          )}
          {categoria.asignacion_automatica && (
            <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800">Unidad asignada automáticamente</span>
          )}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        <label className="text-sm text-gray-700 sm:col-span-2">
          Nombre
          <input
            className="mt-1 w-full p-2 border border-gray-300 rounded disabled:bg-gray-50"
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            disabled={!puedeEditar}
          />
        </label>
        <label className="text-sm text-gray-700">
          Capacidad (personas)
          <input
            type="number"
            min={1}
            className="mt-1 w-full p-2 border border-gray-300 rounded disabled:bg-gray-50"
            value={capacidad}
            onChange={(e) => setCapacidad(e.target.value)}
            disabled={!puedeEditar}
          />
        </label>
        <label className="text-sm text-gray-700">
          Acceso
          <select
            className="mt-1 w-full p-2 border border-gray-300 rounded disabled:bg-gray-50"
            value={acceso}
            onChange={(e) => setAcceso(e.target.value as CategoriaAdmin['acceso'])}
            disabled={!puedeEditar}
          >
            <option value="TODOS">Socios y no socios</option>
            <option value="SOLO_SOCIOS">Solo socios</option>
          </select>
        </label>
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        <label className="text-sm text-gray-700 sm:col-span-2">
          Seña a cobrar online (no reembolsable)
          <input
            type="number"
            min={0}
            step="1"
            placeholder="Vacío = se cobra el total"
            className="mt-1 w-full p-2 border border-gray-300 rounded disabled:bg-gray-50"
            value={montoSena}
            onChange={(e) => setMontoSena(e.target.value)}
            disabled={!puedeEditar}
          />
          <span className="block mt-1 text-xs text-gray-500">
            {montoSena.trim() === ''
              ? 'Se cobra el total de la reserva por Mercado Pago.'
              : 'Solo se cobra esta seña por Mercado Pago; el resto (incluidos los adicionales) se abona en el predio. Afecta solo reservas nuevas.'}
          </span>
        </label>
      </div>

      <div className="flex items-center justify-between">
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input
            type="checkbox"
            checked={activo}
            onChange={(e) => setActivo(e.target.checked)}
            disabled={!puedeEditar}
          />
          Categoría activa (si se desactiva, no se podrá reservar)
        </label>
        {puedeEditar && (
          <button
            onClick={guardarCategoria}
            disabled={guardando}
            className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
          >
            {guardando ? 'Guardando...' : 'Guardar categoría'}
          </button>
        )}
      </div>

      <div>
        <h4 className="text-sm font-medium text-gray-900 mb-2">Tarifa por reserva completa (ARS)</h4>
        <div className="grid gap-3 sm:grid-cols-2">
          {TIPOS.map(({ valor, etiqueta }) => (
            <div key={valor} className="flex items-end gap-2">
              <label className="flex-1 text-sm text-gray-700">
                {etiqueta}
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  placeholder="Sin tarifa"
                  className="mt-1 w-full p-2 border border-gray-300 rounded disabled:bg-gray-50"
                  value={precios[valor] ?? ''}
                  onChange={(e) => setPrecios({ ...precios, [valor]: e.target.value })}
                  disabled={!puedeEditar}
                />
              </label>
              {puedeEditar && (
                <>
                  <button
                    onClick={() => guardarPrecio(valor)}
                    disabled={!precios[valor]}
                    className="px-3 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-40"
                  >
                    Guardar
                  </button>
                  {tieneTarifa(valor) && (
                    <button
                      onClick={() => quitarPrecio(valor)}
                      className="px-3 py-2 border border-gray-300 rounded text-gray-700 hover:bg-gray-100"
                    >
                      Quitar
                    </button>
                  )}
                </>
              )}
            </div>
          ))}
        </div>
        {categoria.acceso === 'SOLO_SOCIOS' && (
          <p className="mt-2 text-xs text-gray-500">
            Esta categoría es solo para socios: una tarifa de no socios no los habilita a reservar.
          </p>
        )}
        <p className="mt-1 text-xs text-gray-500">Los cambios de precio solo afectan reservas nuevas.</p>
      </div>
    </div>
  );
}

export default function CategoriasTab({ categorias, tarifas, puedeEditar, onCambio }: Props) {
  const porTurno = categorias.filter((c) => c.modo_reserva === 'TURNO');

  if (porTurno.length === 0) {
    return <p className="text-sm text-gray-500">No hay categorías por turno configuradas.</p>;
  }

  return (
    <div className="space-y-4">
      {porTurno.map((c) => (
        <TarjetaCategoria
          key={`${c.id_categoria}-${c.nombre}-${c.capacidad}-${c.acceso}-${c.activo}-${c.monto_sena}-${tarifas
            .filter((t) => t.id_categoria === c.id_categoria)
            .map((t) => `${t.tipo_cliente}${t.precio}`)
            .join('|')}`}
          categoria={c}
          tarifas={tarifas.filter((t) => t.id_categoria === c.id_categoria)}
          puedeEditar={puedeEditar}
          onCambio={onCambio}
        />
      ))}
    </div>
  );
}
