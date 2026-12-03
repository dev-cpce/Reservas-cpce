// Validaciones puras para la administración del catálogo de turnos, tarifas y adicionales.
// Sin imports con alias (@/) para poder probarlas con `node --test` (ver tests/).

const PRECIO_MAXIMO = 99_999_999.99;

export function esHoraValida(hora: unknown): hora is string {
  return typeof hora === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(hora);
}

// Código estable a partir del nombre: "Turno Mañana" -> "TURNO_MANANA".
export function generarCodigo(nombre: string): string {
  const base = nombre
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30);
  return base || 'ITEM';
}

// Devuelve un código que no esté en `existentes` (agrega _2, _3...).
export function codigoUnico(nombre: string, existentes: Iterable<string>): string {
  const usados = new Set(existentes);
  const base = generarCodigo(nombre);
  if (!usados.has(base)) return base;
  let n = 2;
  while (usados.has(`${base.slice(0, 27)}_${n}`)) n++;
  return `${base.slice(0, 27)}_${n}`;
}

export function validarNombre(nombre: unknown, etiqueta = 'El nombre'): string {
  if (typeof nombre !== 'string' || nombre.trim().length < 2) {
    throw new Error(`${etiqueta} es obligatorio (mínimo 2 caracteres).`);
  }
  if (nombre.trim().length > 80) {
    throw new Error(`${etiqueta} no puede superar los 80 caracteres.`);
  }
  return nombre.trim();
}

export function validarPrecio(precio: unknown): number {
  const n = typeof precio === 'string' && precio.trim() !== '' ? Number(precio) : precio;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > PRECIO_MAXIMO) {
    throw new Error('El precio debe ser un número mayor o igual a 0.');
  }
  return Math.round(n * 100) / 100;
}

export function validarEnteroPositivo(valor: unknown, etiqueta: string, maximo = 100000): number {
  const n = typeof valor === 'string' && valor.trim() !== '' ? Number(valor) : valor;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > maximo) {
    throw new Error(`${etiqueta} debe ser un número entero entre 1 y ${maximo}.`);
  }
  return n;
}

export function validarCantidadMaxima(valor: unknown): number {
  const n = typeof valor === 'string' && valor.trim() !== '' ? Number(valor) : valor;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 1000) {
    throw new Error('La cantidad máxima debe ser un número entero entre 0 y 1000.');
  }
  return n;
}

export function validarOrden(valor: unknown): number {
  if (valor === undefined || valor === null || valor === '') return 0;
  const n = typeof valor === 'string' ? Number(valor) : valor;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 999) {
    throw new Error('El orden debe ser un número entero entre 0 y 999.');
  }
  return n;
}

export function validarPersonasPorUnidad(valor: unknown): number | null {
  if (valor === undefined || valor === null || valor === '') return null;
  return validarEnteroPositivo(valor, 'Las personas por unidad', 1000);
}

export function validarTurno(input: { nombre: unknown; hora_inicio: unknown; hora_fin: unknown; orden?: unknown }) {
  const nombre = validarNombre(input.nombre, 'El nombre del turno');

  if (!esHoraValida(input.hora_inicio) || !esHoraValida(input.hora_fin)) {
    throw new Error('Las horas deben tener formato HH:MM.');
  }
  if (input.hora_inicio === input.hora_fin) {
    throw new Error('La hora de inicio y la de fin no pueden ser iguales.');
  }

  return {
    nombre,
    hora_inicio: input.hora_inicio,
    hora_fin: input.hora_fin,
    orden: validarOrden(input.orden),
  };
}

// Duración en minutos de un turno; un fin menor o igual al inicio termina al día siguiente.
export function duracionTurnoMinutos(horaInicio: string, horaFin: string): number {
  const [hi, mi] = horaInicio.split(':').map(Number);
  const [hf, mf] = horaFin.split(':').map(Number);
  const inicio = hi * 60 + mi;
  const fin = hf * 60 + mf;
  return fin > inicio ? fin - inicio : fin + 24 * 60 - inicio;
}

// Cuántas personas cubre la cantidad máxima de un adicional "por módulo"; sirve para avisar
// si el máximo configurado supera la capacidad de la categoría.
export function personasCubiertas(cantidadMaxima: number, personasPorUnidad: number | null): number | null {
  return personasPorUnidad ? cantidadMaxima * personasPorUnidad : null;
}

// Seña de una categoría: vacío/null = sin seña (se cobra el total); si no, un importe válido (>= 0).
export function validarMontoSena(valor: unknown): number | null {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === 'string' && valor.trim() === '') return null;
  return validarPrecio(valor);
}
