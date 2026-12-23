'use client';

import { useState, useEffect } from 'react';
import { createClientComponentClient } from '@supabase/auth-helpers-nextjs';
import { SessionContextProvider } from '@supabase/auth-helpers-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Toaster } from 'react-hot-toast';
import { toasterConfig } from '@/lib/notifications';
declare global {
  interface Window {
    supabase: SupabaseClient;
  }
}

export default function SupabaseProvider({ children }: { children: React.ReactNode }) {
  const [supabaseClient] = useState(() => createClientComponentClient());

  // Con la plantilla de correo por defecto, la redirección puede caer en la Site URL
  // (por ejemplo, al enviar desde el panel de Supabase): se reenvía a la página correcta.
  useEffect(() => {
    const { pathname, hash } = window.location;
    const params = new URLSearchParams(hash.slice(1));
    const esEnlaceDeClave =
      params.get('type') === 'recovery' || params.get('error_code') === 'otp_expired';
    if (esEnlaceDeClave && pathname !== '/restablecer') {
      window.location.replace(`/restablecer${hash}`);
    }
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.supabase = supabaseClient;
    }
  }, [supabaseClient]);
  
  return (
    <SessionContextProvider 
      supabaseClient={supabaseClient}
      initialSession={null}
    >
      <Toaster 
        position={toasterConfig.position}
        reverseOrder={toasterConfig.reverseOrder}
        gutter={toasterConfig.gutter}
        containerStyle={toasterConfig.containerStyle}
        toastOptions={toasterConfig.toastOptions}
      />
      {children}
    </SessionContextProvider>
  );
}