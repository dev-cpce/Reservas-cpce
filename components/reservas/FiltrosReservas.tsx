'use client';

import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import { ESPACIOS, Espacio, Periodo, Rango, moverPeriodo } from '@/lib/reservas-filtros';

export interface FiltrosValor {
  periodo: Periodo;
  // Fecha de referencia para día / semana / mes.
  fecha: string;
  // Extremos del modo "Rango".
  desde: string;
  hasta: string;
  espacio: Espacio;
  estado: string;
}

interface FiltrosReservasProps {
  valor: FiltrosValor;
  onChange: (valor: FiltrosValor) => void;
  hoy: string;
  // Rango efectivo que se está mostrando.
  rango: Rango;
}

const CLASE_CAMPO =
  'px-3 py-1 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500';

const claseBoton = (activo: boolean) =>
  `px-3 py-1 text-sm rounded-md border transition-colors ${
    activo
      ? 'bg-blue-600 border-blue-600 text-white'
      : 'bg-white border-gray-300 text-gray-700 hover:bg-blue-50 hover:border-blue-500'
  }`;

const corta = (f: string) => format(parseISO(f), 'dd/MM/yyyy');

export function FiltrosReservas({ valor, onChange, hoy, rango }: FiltrosReservasProps) {
  const { periodo } = valor;
  const cambiar = (cambios: Partial<FiltrosValor>) => onChange({ ...valor, ...cambios });

  const titulo = () => {
    if (periodo === 'mes') {
      const texto = format(parseISO(rango.desde), 'MMMM yyyy', { locale: es });
      return texto.charAt(0).toUpperCase() + texto.slice(1);
    }
    if (rango.desde === rango.hasta) return corta(rango.desde);
    return `${corta(rango.desde)} al ${corta(rango.hasta)}`;
  };

  const botonesPeriodo: { etiqueta: string; activo: boolean; cambios: Partial<FiltrosValor> }[] = [
    { etiqueta: 'Hoy', activo: periodo === 'dia' && valor.fecha === hoy, cambios: { periodo: 'dia', fecha: hoy } },
    { etiqueta: 'Esta semana', activo: periodo === 'semana', cambios: { periodo: 'semana', fecha: hoy } },
    { etiqueta: 'Este mes', activo: periodo === 'mes', cambios: { periodo: 'mes', fecha: hoy } },
    // El rango arranca con las fechas que se están viendo.
    { etiqueta: 'Rango', activo: periodo === 'rango', cambios: { periodo: 'rango', ...rango } },
  ];

  return (
    <div className="p-4 border-b border-gray-200 space-y-3">
      {/* Período */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-16 text-sm text-gray-700">Período:</span>
        {botonesPeriodo.map((b) => (
          <button
            key={b.etiqueta}
            type="button"
            aria-pressed={b.activo}
            onClick={() => cambiar(b.cambios)}
            className={claseBoton(b.activo)}
          >
            {b.etiqueta}
          </button>
        ))}

        {periodo === 'dia' && (
          <input
            type="date"
            aria-label="Fecha"
            value={valor.fecha}
            onChange={(e) => e.target.value && cambiar({ fecha: e.target.value })}
            className={CLASE_CAMPO}
          />
        )}

        {periodo === 'rango' ? (
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1 text-sm text-gray-700">
              Desde
              <input
                type="date"
                value={valor.desde}
                onChange={(e) => e.target.value && cambiar({ desde: e.target.value })}
                className={CLASE_CAMPO}
              />
            </label>
            <label className="flex items-center gap-1 text-sm text-gray-700">
              Hasta
              <input
                type="date"
                value={valor.hasta}
                onChange={(e) => e.target.value && cambiar({ hasta: e.target.value })}
                className={CLASE_CAMPO}
              />
            </label>
          </div>
        ) : (
          <div className="flex items-center gap-1 sm:ml-auto">
            <button
              type="button"
              aria-label="Período anterior"
              onClick={() => cambiar({ fecha: moverPeriodo(periodo, valor.fecha, -1) })}
              className="p-1 rounded-md text-gray-600 hover:bg-gray-100"
            >
              <ChevronLeftIcon className="h-5 w-5" />
            </button>
            <span className="min-w-[11rem] text-center text-sm font-medium text-gray-900">{titulo()}</span>
            <button
              type="button"
              aria-label="Período siguiente"
              onClick={() => cambiar({ fecha: moverPeriodo(periodo, valor.fecha, 1) })}
              className="p-1 rounded-md text-gray-600 hover:bg-gray-100"
            >
              <ChevronRightIcon className="h-5 w-5" />
            </button>
          </div>
        )}
      </div>

      {/* Espacio */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-16 text-sm text-gray-700">Espacio:</span>
        {ESPACIOS.map((e) => (
          <button
            key={e.valor}
            type="button"
            aria-pressed={valor.espacio === e.valor}
            onClick={() => cambiar({ espacio: e.valor })}
            className={claseBoton(valor.espacio === e.valor)}
          >
            {e.etiqueta}
          </button>
        ))}
      </div>

      {/* Estado */}
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="filtro-estado" className="w-16 text-sm text-gray-700">Estado:</label>
        <select
          id="filtro-estado"
          className={CLASE_CAMPO}
          value={valor.estado}
          onChange={(e) => cambiar({ estado: e.target.value })}
        >
          <option value="todos">Todos los estados</option>
          <option value="pendiente">Pendiente</option>
          <option value="senada">Señada (debe saldo)</option>
          <option value="confirmada">Confirmada</option>
          <option value="cancelada">Cancelada</option>
        </select>
      </div>
    </div>
  );
}
