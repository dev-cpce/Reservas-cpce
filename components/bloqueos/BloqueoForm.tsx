'use client';

import { useState } from 'react';
import { RecursoBloqueo, Recurso } from '@/types';
import {
  GrupoBloqueo,
  TIPOS_ESPACIO,
  HORA_FIN_DIA,
  HORA_INICIO_DIA,
  alternarConjunto,
  compararNombres,
  esTodoElDia,
  idsDeTipo,
  tipoDe,
} from '@/lib/bloqueos-agrupados';

interface BloqueoFormProps {
  // Al editar se recibe el bloqueo completo (con todos sus recursos).
  grupo?: GrupoBloqueo;
  recursos: Recurso[];
  onSubmit: (data: Omit<RecursoBloqueo, 'id_bloqueo' | 'created_at'>[]) => Promise<void>;
  isSubmitting: boolean;
  onCancel: () => void;
}

const MAX_DIAS_RANGO = 366;

const CLASE_CAMPO =
  'w-full p-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500';

const hhmm = (h?: string) => (h ? h.slice(0, 5) : '');

export default function BloqueoForm({
  grupo,
  recursos,
  onSubmit,
  isSubmitting,
  onCancel
}: BloqueoFormProps) {
  const [idsRecursos, setIdsRecursos] = useState<number[]>(grupo?.idsRecursos ?? []);
  const [fecha, setFecha] = useState(grupo?.fecha || '');
  const [fechaHasta, setFechaHasta] = useState(grupo?.fecha_fin || '');
  const [todoElDia, setTodoElDia] = useState(
    grupo ? esTodoElDia(grupo.hora_inicio, grupo.hora_fin) : false
  );
  const [horaInicio, setHoraInicio] = useState(hhmm(grupo?.hora_inicio));
  const [horaFin, setHoraFin] = useState(hhmm(grupo?.hora_fin));
  const [motivo, setMotivo] = useState(grupo?.motivo || '');
  const [activo, setActivo] = useState<boolean>(grupo?.activo ?? true);
  const [error, setError] = useState('');

  const toggleRecurso = (id: number) => {
    setIdsRecursos((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const cambiarTodoElDia = (marcado: boolean) => {
    setTodoElDia(marcado);
    if (marcado) {
      setHoraInicio(HORA_INICIO_DIA);
      setHoraFin(HORA_FIN_DIA);
    }
  };

  const todosLosIds = recursos.map((r) => r.id_recurso);
  const todosMarcados = todosLosIds.length > 0 && todosLosIds.every((id) => idsRecursos.includes(id));

  // Recursos ordenados por tipo y nombre (Quincho 2 antes que Quincho 10).
  const ordenados = [...recursos].sort(
    (a, b) =>
      TIPOS_ESPACIO.findIndex((t) => t.valor === tipoDe(a.tipo_recurso)) -
        TIPOS_ESPACIO.findIndex((t) => t.valor === tipoDe(b.tipo_recurso)) ||
      compararNombres(a.nombre, b.nombre)
  );

  const atajos = [
    { etiqueta: 'Todos', ids: todosLosIds },
    ...TIPOS_ESPACIO.map((t) => ({ etiqueta: t.etiqueta, ids: idsDeTipo(recursos, t.valor) })).filter(
      (a) => a.ids.length > 0
    ),
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (idsRecursos.length === 0) {
      setError('Debe seleccionar al menos un recurso');
      return;
    }

    if (!fecha) {
      setError('La fecha es obligatoria');
      return;
    }

    if (!horaInicio || !horaFin) {
      setError('Debe especificar hora de inicio y hora de fin');
      return;
    }

    if (horaFin === horaInicio) {
      setError('La hora de fin no puede ser igual a la hora de inicio');
      return;
    }

    const fechaFin = fechaHasta || fecha;

    if (fechaFin < fecha) {
      setError('La fecha hasta no puede ser anterior a la fecha desde');
      return;
    }

    const cantidadDias =
      (new Date(`${fechaFin}T00:00:00Z`).getTime() - new Date(`${fecha}T00:00:00Z`).getTime()) /
        (24 * 60 * 60 * 1000) +
      1;

    if (cantidadDias > MAX_DIAS_RANGO) {
      setError(`El rango no puede superar ${MAX_DIAS_RANGO} días`);
      return;
    }

    // Un bloqueo por recurso seleccionado; el rango de fechas queda en una sola
    // fila (fecha/fecha_fin), sin generar una fila por día.
    const payload = idsRecursos.map((idRecurso) => ({
      id_recurso: idRecurso,
      fecha,
      fecha_fin: fechaFin,
      hora_inicio: horaInicio,
      hora_fin: horaFin,
      motivo: motivo.trim() || null,
      activo
    }));

    try {
      await onSubmit(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al guardar el bloqueo');
    }
  };

  return (
    <div className="bg-white p-6 rounded-lg shadow">
      <h2 className="text-xl font-semibold mb-4">
        {grupo ? 'Editar Bloqueo' : 'Nuevo Bloqueo'}
      </h2>

      {error && (
        <div className="mb-4 p-3 bg-red-100 border border-red-400 text-red-700 rounded">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <div className="mb-4">
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <span className="text-sm font-medium text-gray-700">Recursos</span>
            <span className="text-xs text-gray-500">
              ({idsRecursos.length} seleccionado{idsRecursos.length === 1 ? '' : 's'})
            </span>
            <div className="flex flex-wrap gap-2 sm:ml-auto">
              {atajos.map((a) => {
                const activoAtajo =
                  a.ids.length > 0 && a.ids.every((id) => idsRecursos.includes(id));
                return (
                  <button
                    key={a.etiqueta}
                    type="button"
                    aria-pressed={activoAtajo}
                    onClick={() =>
                      setIdsRecursos((prev) =>
                        a.etiqueta === 'Todos'
                          ? todosMarcados ? [] : todosLosIds
                          : alternarConjunto(prev, a.ids)
                      )
                    }
                    className={`px-3 py-1 text-xs rounded-md border transition-colors ${
                      activoAtajo
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'bg-white border-gray-300 text-gray-700 hover:bg-blue-50 hover:border-blue-500'
                    }`}
                  >
                    {a.etiqueta}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1 p-3 border border-gray-300 rounded max-h-64 overflow-y-auto">
            {ordenados.map((recurso) => (
              <label key={recurso.id_recurso} className="flex items-center gap-2 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={idsRecursos.includes(recurso.id_recurso)}
                  onChange={() => toggleRecurso(recurso.id_recurso)}
                />
                {recurso.nombre}
              </label>
            ))}
          </div>
        </div>

        <div className="mb-4 grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="fecha" className="block mb-2 text-sm font-medium text-gray-700">
              Fecha desde
            </label>
            <input
              type="date"
              id="fecha"
              value={fecha}
              onChange={(e) => setFecha(e.target.value)}
              className={CLASE_CAMPO}
              required
            />
          </div>
          <div>
            <label htmlFor="fechaHasta" className="block mb-2 text-sm font-medium text-gray-700">
              Fecha hasta (opcional)
            </label>
            <input
              type="date"
              id="fechaHasta"
              value={fechaHasta}
              min={fecha || undefined}
              onChange={(e) => setFechaHasta(e.target.value)}
              className={CLASE_CAMPO}
            />
          </div>
        </div>

        <div className="mb-2 grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="horaInicio" className="block mb-2 text-sm font-medium text-gray-700">
              Hora de Inicio
            </label>
            <input
              type="time"
              id="horaInicio"
              value={horaInicio}
              onChange={(e) => setHoraInicio(e.target.value)}
              disabled={todoElDia}
              className={`${CLASE_CAMPO} disabled:bg-gray-100 disabled:text-gray-500`}
              required
            />
          </div>
          <div>
            <label htmlFor="horaFin" className="block mb-2 text-sm font-medium text-gray-700">
              Hora de Fin
            </label>
            <input
              type="time"
              id="horaFin"
              value={horaFin}
              onChange={(e) => setHoraFin(e.target.value)}
              disabled={todoElDia}
              className={`${CLASE_CAMPO} disabled:bg-gray-100 disabled:text-gray-500`}
              required
            />
          </div>
        </div>
        <label className="mb-4 flex items-center gap-2 text-sm text-gray-700">
          <input
            type="checkbox"
            checked={todoElDia}
            onChange={(e) => cambiarTodoElDia(e.target.checked)}
          />
          Todo el día ({HORA_INICIO_DIA} a {HORA_FIN_DIA})
        </label>

        <div className="mb-4">
          <label htmlFor="motivo" className="block mb-2 text-sm font-medium text-gray-700">
            Motivo
          </label>
          <input
            type="text"
            id="motivo"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            className={CLASE_CAMPO}
            placeholder="Ej: Mantenimiento programado"
          />
        </div>

        <div className="mb-6">
          <label htmlFor="activo" className="block mb-2 text-sm font-medium text-gray-700">
            Estado
          </label>
          <select
            id="activo"
            value={activo ? '1' : '0'}
            onChange={(e) => setActivo(e.target.value === '1')}
            className={CLASE_CAMPO}
            required
          >
            <option value="1">Activo</option>
            <option value="0">Inactivo</option>
          </select>
        </div>

        <div className="flex justify-end space-x-3">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 border border-gray-300 rounded text-gray-700 hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-gray-400"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="px-4 py-2 bg-blue-600 rounded text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
          >
            {isSubmitting ? 'Guardando...' : grupo ? 'Actualizar Bloqueo' : 'Crear Bloqueo'}
          </button>
        </div>
      </form>
    </div>
  );
}
