'use client';

import { MagnifyingGlassIcon, XMarkIcon } from '@heroicons/react/24/outline';

// Estilo único de los campos de formulario del sistema (el mismo del formulario de reservas).
export const CLASE_CAMPO =
  'mt-1 block w-full rounded-md border border-gray-300 shadow-sm px-3 py-2 text-sm focus:border-blue-500 focus:ring focus:ring-blue-500 focus:ring-opacity-50';

interface CampoBusquedaProps {
  value: string;
  onChange: (valor: string) => void;
  placeholder: string;
  // Si se informa, aparece el botón "Buscar" y Enter dispara la búsqueda.
  onBuscar?: () => void;
  buscando?: boolean;
  disabled?: boolean;
}

// Buscador de clientes con el mismo aspecto en todas las secciones:
// lupa a la izquierda, botón de limpiar a la derecha y, opcionalmente, botón "Buscar".
export default function CampoBusqueda({
  value,
  onChange,
  placeholder,
  onBuscar,
  buscando = false,
  disabled = false,
}: CampoBusquedaProps) {
  return (
    <div className="flex">
      <div className="relative flex-grow">
        <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-gray-400 pointer-events-none">
          <MagnifyingGlassIcon className="h-5 w-5" />
        </span>
        <input
          type="text"
          className={`${CLASE_CAMPO} mt-0 pl-10 pr-10 ${onBuscar ? 'rounded-r-none' : ''}`}
          placeholder={placeholder}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={
            onBuscar
              ? (e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    onBuscar();
                  }
                }
              : undefined
          }
        />
        {value && (
          <button
            type="button"
            onClick={() => onChange('')}
            className="absolute inset-y-0 right-0 flex items-center pr-3 text-gray-400 hover:text-gray-700"
            title="Limpiar búsqueda"
          >
            <XMarkIcon className="h-5 w-5" />
          </button>
        )}
      </div>

      {onBuscar && (
        <button
          type="button"
          onClick={onBuscar}
          disabled={buscando || disabled}
          className="px-4 py-2 bg-blue-600 text-white rounded-r-md hover:bg-blue-700 disabled:opacity-50"
        >
          {buscando ? 'Buscando...' : 'Buscar'}
        </button>
      )}
    </div>
  );
}
