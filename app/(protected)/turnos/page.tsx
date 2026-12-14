'use client';

import { useCallback, useEffect, useState } from 'react';
import clsx from 'clsx';
import type { CatalogoAdmin } from '@/types/turnos';
import TurnosTab from '@/components/turnos/TurnosTab';
import CategoriasTab from '@/components/turnos/CategoriasTab';
import AdicionalesTab from '@/components/turnos/AdicionalesTab';
import PadelTab from '@/components/turnos/PadelTab';
import { obtenerCatalogoAdmin, obtenerPermisosCatalogo } from '@/app/api/turnos/actions';

type Pestania = 'turnos' | 'padel' | 'categorias' | 'adicionales';

const PESTANIAS: { id: Pestania; etiqueta: string }[] = [
  { id: 'turnos', etiqueta: 'Turnos' },
  { id: 'padel', etiqueta: 'Pádel: tarifas' },
  { id: 'categorias', etiqueta: 'Salones y quinchos: capacidad y tarifas' },
  { id: 'adicionales', etiqueta: 'Adicionales' },
];

export default function TurnosPage() {
  const [catalogo, setCatalogo] = useState<CatalogoAdmin | null>(null);
  const [permisos, setPermisos] = useState({ puedeVer: false, puedeEditar: false });
  const [pestania, setPestania] = useState<Pestania>('turnos');
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');

  const cargar = useCallback(async () => {
    try {
      const p = await obtenerPermisosCatalogo();
      setPermisos(p);
      if (p.puedeVer) {
        setCatalogo(await obtenerCatalogoAdmin());
      }
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al cargar la configuración.');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  if (cargando) {
    return (
      <div className="flex justify-center py-12">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-500"></div>
      </div>
    );
  }

  if (!permisos.puedeVer || !catalogo) {
    return (
      <div className="container mx-auto px-4 py-6">
        <div className="p-4 bg-red-100 border-l-4 border-red-500 text-red-700">
          {error || 'No tenés permisos para ver turnos, tarifas y adicionales.'}
        </div>
      </div>
    );
  }

  return (
    <div className="container mx-auto px-4 py-6 space-y-6">
      {error && <div className="p-4 bg-red-100 border-l-4 border-red-500 text-red-700">{error}</div>}

      <div className="border-b border-gray-200 flex gap-6">
        {PESTANIAS.map((p) => (
          <button
            key={p.id}
            onClick={() => setPestania(p.id)}
            className={clsx(
              'pb-3 text-sm font-medium border-b-2 -mb-px',
              pestania === p.id
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-gray-600 hover:text-gray-900'
            )}
          >
            {p.etiqueta}
          </button>
        ))}
      </div>

      {pestania === 'turnos' && (
        <TurnosTab turnos={catalogo.turnos} puedeEditar={permisos.puedeEditar} onCambio={cargar} />
      )}
      {pestania === 'padel' && <PadelTab puedeEditar={permisos.puedeEditar} />}
      {pestania === 'categorias' && (
        <CategoriasTab
          categorias={catalogo.categorias}
          tarifas={catalogo.tarifas}
          puedeEditar={permisos.puedeEditar}
          onCambio={cargar}
        />
      )}
      {pestania === 'adicionales' && (
        <AdicionalesTab
          categorias={catalogo.categorias}
          adicionales={catalogo.adicionales}
          adicionalesCategoria={catalogo.adicionalesCategoria}
          puedeEditar={permisos.puedeEditar}
          onCambio={cargar}
        />
      )}
    </div>
  );
}
