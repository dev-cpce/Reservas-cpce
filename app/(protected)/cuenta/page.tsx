'use client';

import { useState } from 'react';
import { useSupabaseClient } from '@supabase/auth-helpers-react';

import { claseBoton, claseCampo } from '@/components/auth/TarjetaAcceso';
import { mensajeErrorClave, validarClaveNueva } from '@/lib/auth/contrasena';

const campos = [
  { id: 'actual', etiqueta: 'Contraseña actual', autoComplete: 'current-password' },
  { id: 'nueva', etiqueta: 'Contraseña nueva', autoComplete: 'new-password' },
  { id: 'repetida', etiqueta: 'Repetir contraseña nueva', autoComplete: 'new-password' },
] as const;

const vacio = { actual: '', nueva: '', repetida: '' };

export default function CuentaPage() {
  const supabase = useSupabaseClient();
  const [valores, setValores] = useState(vacio);
  const [guardando, setGuardando] = useState(false);
  const [mensaje, setMensaje] = useState<{ ok: boolean; texto: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMensaje(null);

    const invalida = validarClaveNueva(valores.nueva, valores.repetida);
    if (invalida) {
      setMensaje({ ok: false, texto: invalida });
      return;
    }

    setGuardando(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user?.email) {
        setMensaje({ ok: false, texto: 'Tu sesión venció. Volvé a iniciar sesión.' });
        return;
      }

      // Confirma que quien cambia la clave conoce la actual.
      const { error: errorActual } = await supabase.auth.signInWithPassword({
        email: user.email,
        password: valores.actual,
      });
      if (errorActual) {
        setMensaje({
          ok: false,
          texto:
            errorActual.code === 'invalid_credentials'
              ? 'La contraseña actual no es correcta.'
              : mensajeErrorClave(errorActual),
        });
        return;
      }

      const { error } = await supabase.auth.updateUser({
        password: valores.nueva,
        current_password: valores.actual,
      });
      if (error) {
        setMensaje({ ok: false, texto: mensajeErrorClave(error) });
        return;
      }

      await supabase.auth.signOut({ scope: 'others' });
      setValores(vacio);
      setMensaje({ ok: true, texto: 'Tu contraseña se cambió correctamente.' });
    } catch {
      setMensaje({ ok: false, texto: 'Ha ocurrido un error inesperado. Volvé a intentarlo.' });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="max-w-md bg-white rounded-xl shadow-sm border border-gray-200 p-6">
      <h2 className="text-lg font-semibold text-gray-900 mb-4">Cambiar contraseña</h2>
      <form onSubmit={handleSubmit} className="space-y-4">
        {mensaje && (
          <div
            role="status"
            className={`p-3 text-sm rounded-lg ${mensaje.ok ? 'text-green-700 bg-green-100' : 'text-red-700 bg-red-100'}`}
          >
            {mensaje.texto}
          </div>
        )}
        {campos.map((campo) => (
          <div key={campo.id}>
            <label htmlFor={campo.id} className="block text-sm font-medium text-gray-700 mb-2">
              {campo.etiqueta}
            </label>
            <input
              id={campo.id}
              type="password"
              required
              autoComplete={campo.autoComplete}
              value={valores[campo.id]}
              onChange={(e) => setValores((v) => ({ ...v, [campo.id]: e.target.value }))}
              className={claseCampo}
            />
          </div>
        ))}
        <button type="submit" disabled={guardando} className={claseBoton}>
          {guardando ? 'Guardando...' : 'Cambiar contraseña'}
        </button>
      </form>
    </div>
  );
}
