'use client';

import { useState } from 'react';
import Link from 'next/link';
import { createClient, isAuthRetryableFetchError } from '@supabase/supabase-js';

import TarjetaAcceso, { claseBoton, claseCampo } from '@/components/auth/TarjetaAcceso';

export default function OlvideContrasenaPage() {
  const [email, setEmail] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [enviado, setEnviado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setEnviando(true);
    setError(null);

    // Cliente aparte con flujo "implicit": el de la app usa PKCE, y ese enlace
    // solo funciona en el mismo navegador desde el que se pidió.
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        auth: {
          flowType: 'implicit',
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
          storageKey: 'sb-recuperacion',
        },
      }
    );

    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/restablecer`,
    });

    setEnviando(false);

    // Solo se informa la falta de conexión. Cualquier otra respuesta (por ejemplo,
    // el límite de envíos) puede depender de que el correo exista, así que no se muestra.
    if (error && isAuthRetryableFetchError(error) && error.status === 0) {
      setError('No se pudo conectar. Revisá tu conexión y volvé a intentarlo.');
      return;
    }
    if (error) console.error('Recuperación de contraseña:', error.message);
    setEnviado(true);
  };

  return (
    <TarjetaAcceso titulo="Recuperar contraseña">
      {enviado ? (
        <p className="text-gray-700">
          Si el correo está registrado, en unos minutos vas a recibir un enlace para elegir una
          contraseña nueva. Revisá también la carpeta de spam. Si no llega, esperá un momento antes
          de pedir otro.
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="p-3 text-sm text-red-700 bg-red-100 rounded-lg">{error}</div>
          )}
          <p className="text-gray-600 text-sm">
            Ingresá tu correo y te mandamos un enlace para elegir una contraseña nueva.
          </p>
          <div>
            <label htmlFor="email" className="block text-sm font-medium text-gray-700 mb-2">
              Correo electrónico
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={claseCampo}
              placeholder="ejemplo@correo.com"
            />
          </div>
          <button type="submit" disabled={enviando} className={claseBoton}>
            {enviando ? 'Enviando...' : 'Enviar enlace'}
          </button>
        </form>
      )}
      <Link href="/login" className="block mt-6 text-sm font-medium text-blue-600 hover:text-blue-500">
        Volver a iniciar sesión
      </Link>
    </TarjetaAcceso>
  );
}
