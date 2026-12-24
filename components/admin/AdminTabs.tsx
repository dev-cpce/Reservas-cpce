'use client';

import { useState } from 'react';
import clsx from 'clsx';

import AuditoriaPanel from '@/components/admin/AuditoriaPanel';
import MonitoreoPanel from '@/components/admin/MonitoreoPanel';

const PESTANAS = [
  { id: 'monitoreo', titulo: 'Monitoreo técnico' },
  { id: 'auditoria', titulo: 'Auditoría' },
] as const;

export default function AdminTabs() {
  const [activa, setActiva] = useState<(typeof PESTANAS)[number]['id']>('monitoreo');

  return (
    <>
      <div className="container mx-auto flex gap-2 border-b border-gray-200 px-4">
        {PESTANAS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setActiva(p.id)}
            className={clsx(
              'border-b-2 px-4 py-2 text-sm font-medium',
              activa === p.id
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-gray-600 hover:text-gray-900'
            )}
          >
            {p.titulo}
          </button>
        ))}
      </div>
      {activa === 'monitoreo' ? <MonitoreoPanel /> : <AuditoriaPanel />}
    </>
  );
}
