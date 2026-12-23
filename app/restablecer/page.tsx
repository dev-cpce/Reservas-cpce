'use client';

import { useEffect, useRef, useState } from 'react';
import { useSupabaseClient } from '@supabase/auth-helpers-react';
import type { AuthError } from '@supabase/supabase-js';

import TarjetaAcceso, { claseBoton, claseCampo } from '@/components/auth/TarjetaAcceso';
import { mensajeErrorClave, validarClaveNueva } from '@/lib/auth/contrasena';

// El enlace llega de una de estas dos formas, según la plantilla de correo de Supabase:
//   ?token_hash=...&type=recovery                     (plantilla recomendada)
//   #access_token=...&refresh_token=...&type=recovery (plantilla por defecto)
type Enlace =
  | { tipo: 'token_hash'; tokenHash: string }
  | { tipo: 'tokens'; accessToken: string; refreshToken: string };

function leerEnlace(): Enlace | null {
  const query = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.slice(1));

  const tokenHash = query.get('token_hash');
  if (tokenHash && query.get('type') === 'recovery') {
    return { tipo: 'token_hash', tokenHash };
  }

  const accessToken = hash.get('access_token');
  const refreshToken = hash.get('refresh_token');
  if (accessToken && refreshToken && hash.get('type') === 'recovery') {
    return { tipo: 'tokens', accessToken, refreshToken };
  }

  return null;
}

export default function RestablecerPage() {
  const supabase = useSupabaseClient();
  const enlace = useRef<Enlace | null>(null);
  const leido = useRef(false);
  const verificado = useRef(false);

  const [estado, setEstado] = useState<'cargando' | 'formulario' | 'invalido' | 'listo'>('cargando');
  const [clave, setClave] = useState('');
  const [repetida, setRepetida] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (leido.current) return;
    leido.current = true;

    enlace.current = leerEnlace();
    setEstado(enlace.current ? 'formulario' : 'invalido');
    // Se quitan los tokens de la barra de direcciones y del historial.
    window.history.replaceState(window.history.state, '', window.location.pathname);
  }, []);

  // El enlace se canjea recién al guardar: así los antivirus de correo que abren
  // los enlaces para revisarlos no lo gastan.
  const verificarEnlace = async (): Promise<AuthError | null> => {
    const actual = enlace.current!;
    const { error } =
      actual.tipo === 'token_hash'
        ? await supabase.auth.verifyOtp({ type: 'recovery', token_hash: actual.tokenHash })
        : await supabase.auth.setSession({
            access_token: actual.accessToken,
            refresh_token: actual.refreshToken,
          });
    return error;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const invalida = validarClaveNueva(clave, repetida);
    if (invalida) {
      setError(invalida);
      return;
    }

    setGuardando(true);
    try {
      if (!verificado.current) {
        const errorEnlace = await verificarEnlace();
        if (errorEnlace) {
          setEstado('invalido');
          return;
        }
        verificado.current = true;
      }

      const { error } = await supabase.auth.updateUser({ password: clave });
      if (error) {
        setError(mensajeErrorClave(error));
        return;
      }

      // Cierra todas las sesiones abiertas con la contraseña anterior.
      await supabase.auth.signOut();
      setEstado('listo');
    } catch {
      setError('Ha ocurrido un error inesperado. Volvé a intentarlo.');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <TarjetaAcceso titulo="Elegir contraseña nueva">
      {estado === 'cargando' && <p className="text-gray-600">Cargando...</p>}

      {estado === 'invalido' && (
        <>
          <p className="text-gray-700">El enlace no es válido, ya se usó o venció.</p>
          <a href="/olvide-contrasena" className="block mt-6 text-sm font-medium text-blue-600 hover:text-blue-500">
            Pedir un enlace nuevo
          </a>
        </>
      )}

      {estado === 'listo' && (
        <>
          <p className="text-gray-700">Tu contraseña se cambió correctamente.</p>
          <a href="/login" className={`${claseBoton} mt-6`}>
            Iniciar sesión
          </a>
        </>
      )}

      {estado === 'formulario' && (
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="p-3 text-sm text-red-700 bg-red-100 rounded-lg">{error}</div>
          )}
          <div>
            <label htmlFor="clave" className="block text-sm font-medium text-gray-700 mb-2">
              Contraseña nueva
            </label>
            <input
              id="clave"
              type="password"
              required
              autoComplete="new-password"
              value={clave}
              onChange={(e) => setClave(e.target.value)}
              className={claseCampo}
            />
          </div>
          <div>
            <label htmlFor="repetida" className="block text-sm font-medium text-gray-700 mb-2">
              Repetir contraseña
            </label>
            <input
              id="repetida"
              type="password"
              required
              autoComplete="new-password"
              value={repetida}
              onChange={(e) => setRepetida(e.target.value)}
              className={claseCampo}
            />
          </div>
          <button type="submit" disabled={guardando} className={claseBoton}>
            {guardando ? 'Guardando...' : 'Guardar contraseña'}
          </button>
        </form>
      )}
    </TarjetaAcceso>
  );
}
