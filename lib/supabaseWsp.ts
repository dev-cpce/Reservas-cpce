import 'server-only';

import { createClient } from '@supabase/supabase-js';

// Cliente para las rutas /api/external que usa el bot de WhatsApp. El encabezado
// llega a la base y el trigger de auditoría registra el cambio como "Asistente WSP".
export function crearClienteWsp(url: string, key: string) {
  return createClient(url, key, {
    global: { headers: { 'x-origen': 'asistente-wsp' } },
  });
}
