import type { AuthError } from '@supabase/supabase-js';

export const LARGO_MINIMO_CLAVE = 8;

export function validarClaveNueva(clave: string, repetida: string): string | null {
  if (clave.length < LARGO_MINIMO_CLAVE) {
    return `La contraseña debe tener al menos ${LARGO_MINIMO_CLAVE} caracteres.`;
  }
  if (clave !== repetida) {
    return 'Las contraseñas no coinciden.';
  }
  return null;
}

export function mensajeErrorClave(error: AuthError): string {
  switch (error.code) {
    case 'same_password':
      return 'La contraseña nueva tiene que ser distinta de la actual.';
    case 'weak_password':
      return 'La contraseña es demasiado débil. Usá una más larga o combiná letras, números y símbolos.';
    case 'over_request_rate_limit':
      return 'Demasiados intentos. Esperá unos minutos y volvé a probar.';
    default:
      return 'No se pudo cambiar la contraseña. Volvé a intentarlo.';
  }
}
