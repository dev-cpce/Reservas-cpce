'use client';

import { useRef, useState } from 'react';

interface Props {
  idReserva: number;
  mensaje: string;
  link: string;
  onClose: () => void;
}

export default function CobroModal({ idReserva, mensaje, link, onClose }: Props) {
  const [copiado, setCopiado] = useState<'mensaje' | 'link' | 'error' | null>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  const copiar = async (texto: string, que: 'mensaje' | 'link') => {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(que);
    } catch {
      // Sin permiso de portapapeles: se deja el texto seleccionado para copiar a mano.
      areaRef.current?.select();
      setCopiado('error');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="titulo-cobro" className="w-full max-w-lg rounded-lg bg-white p-6 shadow-xl">
        <h2 id="titulo-cobro" className="text-lg font-semibold text-gray-900">
          Link de pago · reserva #{idReserva}
        </h2>
        <p className="mb-3 text-sm text-gray-500">Copiá el mensaje y pegalo en Mensajes o en WhatsApp.</p>

        <textarea
          ref={areaRef}
          readOnly
          value={mensaje}
          rows={14}
          className="w-full rounded-md border border-gray-300 bg-gray-50 p-3 text-sm"
        />

        <p role="status" className="min-h-5 mt-1 text-sm">
          {copiado === 'mensaje' && <span className="text-green-700">Mensaje copiado.</span>}
          {copiado === 'link' && <span className="text-green-700">Link copiado.</span>}
          {copiado === 'error' && <span className="text-red-600">No se pudo copiar: usá Ctrl+C sobre el texto seleccionado.</span>}
        </p>

        <div className="mt-3 flex flex-wrap justify-end gap-3">
          <button type="button" onClick={onClose} className="px-4 py-2 border border-gray-300 rounded-md text-sm font-medium text-gray-700 hover:bg-gray-50">
            Cerrar
          </button>
          <button type="button" onClick={() => copiar(link, 'link')} className="px-4 py-2 border border-blue-600 rounded-md text-sm font-medium text-blue-600 hover:bg-blue-50">
            Copiar solo el link
          </button>
          <button type="button" onClick={() => copiar(mensaje, 'mensaje')} className="px-4 py-2 bg-blue-600 rounded-md text-sm font-medium text-white hover:bg-blue-700">
            Copiar mensaje
          </button>
        </div>
      </div>
    </div>
  );
}
