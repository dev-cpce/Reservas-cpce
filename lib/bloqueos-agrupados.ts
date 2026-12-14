// Agrupa los bloqueos que se cargaron juntos (un registro por recurso) para mostrarlos
// como una sola fila. Funciones puras, sin imports con alias (@/), para probarlas con
// `node --test` (ver tests/). No cambia cómo se guardan ni cómo se aplican los bloqueos.

export type TipoEspacio = 'CANCHA' | 'SALON' | 'QUINCHO' | 'OTRO';

export interface RecursoMin {
  id_recurso: number;
  nombre: string;
  tipo_recurso?: string | null;
}

export interface BloqueoMin {
  id_bloqueo: number;
  id_recurso: number;
  fecha: string;
  fecha_fin?: string | null;
  hora_inicio: string;
  hora_fin: string;
  motivo?: string | null;
  activo: boolean;
}

export interface GrupoBloqueo {
  clave: string;
  ids: number[];
  idsRecursos: number[];
  nombresRecursos: string[];
  etiqueta: string;
  tipos: TipoEspacio[];
  fecha: string;
  fecha_fin: string;
  hora_inicio: string;
  hora_fin: string;
  motivo: string | null;
  activo: boolean;
}

export const TIPOS_ESPACIO: { valor: TipoEspacio; etiqueta: string; plural: string }[] = [
  { valor: 'CANCHA', etiqueta: 'Pádel', plural: 'Canchas de pádel' },
  { valor: 'SALON', etiqueta: 'Salones', plural: 'Salones' },
  { valor: 'QUINCHO', etiqueta: 'Quinchos', plural: 'Quinchos' },
  { valor: 'OTRO', etiqueta: 'Otros', plural: 'Otros' },
];

export const tipoDe = (tipo?: string | null): TipoEspacio =>
  tipo === 'CANCHA' || tipo === 'SALON' || tipo === 'QUINCHO' ? tipo : 'OTRO';

export const compararNombres = (a: string, b: string) =>
  a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' });

const hhmm = (h: string) => String(h ?? '').slice(0, 5);

// "Todo el día" = desde la apertura (08:00) hasta las 23:59: antes de las 08:00 no se
// reserva y después de las 23:59 tampoco (un turno de pádel de 90 minutos ya no entra).
export const HORA_INICIO_DIA = '08:00';
export const HORA_FIN_DIA = '23:59';

// También reconoce los bloqueos "todo el día" cargados antes con 00:00 a 23:59.
export const esTodoElDia = (inicio: string, fin: string) =>
  (hhmm(inicio) === HORA_INICIO_DIA || hhmm(inicio) === '00:00') && hhmm(fin) === HORA_FIN_DIA;

export function agruparBloqueos(bloqueos: BloqueoMin[], recursos: RecursoMin[]): GrupoBloqueo[] {
  const porId = new Map(recursos.map((r) => [r.id_recurso, r]));
  const mapa = new Map<string, BloqueoMin[]>();

  for (const b of bloqueos) {
    const fin = b.fecha_fin || b.fecha;
    const clave = [b.fecha, fin, hhmm(b.hora_inicio), hhmm(b.hora_fin), (b.motivo ?? '').trim(), b.activo ? 1 : 0].join('|');
    const lista = mapa.get(clave);
    if (lista) lista.push(b);
    else mapa.set(clave, [b]);
  }

  return Array.from(mapa, ([clave, filas]) => {
    const primero = filas[0];
    const unicos = new Map<number, BloqueoMin>();
    filas.forEach((f) => unicos.set(f.id_recurso, unicos.get(f.id_recurso) ?? f));

    const participantes = Array.from(unicos.keys())
      .map((id) => porId.get(id) ?? { id_recurso: id, nombre: `Recurso ${id}`, tipo_recurso: null })
      .sort((a, b) => compararNombres(a.nombre, b.nombre));

    return {
      clave,
      ids: filas.map((f) => f.id_bloqueo).sort((a, b) => a - b),
      idsRecursos: participantes.map((r) => r.id_recurso),
      nombresRecursos: participantes.map((r) => r.nombre),
      etiqueta: etiquetarRecursos(participantes, recursos),
      tipos: Array.from(new Set(participantes.map((r) => tipoDe(r.tipo_recurso)))),
      fecha: primero.fecha,
      fecha_fin: primero.fecha_fin || primero.fecha,
      hora_inicio: primero.hora_inicio,
      hora_fin: primero.hora_fin,
      motivo: (primero.motivo ?? '').trim() || null,
      activo: primero.activo,
    };
  });
}

// "Quinchos (8)" si están todos los de ese tipo; si no, los nombres.
export function etiquetarRecursos(participantes: RecursoMin[], todos: RecursoMin[]): string {
  if (todos.length > 1 && todos.every((t) => participantes.some((p) => p.id_recurso === t.id_recurso))) {
    return 'Todos los recursos';
  }

  const partes: string[] = [];
  for (const { valor, plural } of TIPOS_ESPACIO) {
    const elegidos = participantes.filter((p) => tipoDe(p.tipo_recurso) === valor);
    if (elegidos.length === 0) continue;
    const total = todos.filter((t) => tipoDe(t.tipo_recurso) === valor).length;
    partes.push(elegidos.length > 1 && elegidos.length === total ? `${plural} (${total})` : elegidos.map((e) => e.nombre).join(', '));
  }
  return partes.join(', ');
}

export const esPasado = (g: Pick<GrupoBloqueo, 'fecha_fin'>, hoy: string) => g.fecha_fin < hoy;

// Vigentes y próximos: lo más cercano primero. Pasados: lo más reciente primero.
export function ordenarGrupos(grupos: GrupoBloqueo[], pasados: boolean): GrupoBloqueo[] {
  const copia = [...grupos];
  return pasados
    ? copia.sort((a, b) => b.fecha_fin.localeCompare(a.fecha_fin) || b.fecha.localeCompare(a.fecha) || hhmm(a.hora_inicio).localeCompare(hhmm(b.hora_inicio)))
    : copia.sort((a, b) => a.fecha.localeCompare(b.fecha) || hhmm(a.hora_inicio).localeCompare(hhmm(b.hora_inicio)) || compararNombres(a.etiqueta, b.etiqueta));
}

export function filtrarGrupos(
  grupos: GrupoBloqueo[],
  { hoy, pasados, espacio }: { hoy: string; pasados: boolean; espacio: TipoEspacio | 'todos' }
): GrupoBloqueo[] {
  return ordenarGrupos(
    grupos.filter((g) => esPasado(g, hoy) === pasados && (espacio === 'todos' || g.tipos.includes(espacio))),
    pasados
  );
}

// Para los atajos del formulario: ids de los recursos de un tipo.
export const idsDeTipo = (recursos: RecursoMin[], tipo: TipoEspacio) =>
  recursos.filter((r) => tipoDe(r.tipo_recurso) === tipo).map((r) => r.id_recurso);

// Alterna la selección de un conjunto: si ya están todos, los quita; si no, los agrega.
export function alternarConjunto(seleccion: number[], conjunto: number[]): number[] {
  if (conjunto.length === 0) return seleccion;
  const todos = conjunto.every((id) => seleccion.includes(id));
  return todos
    ? seleccion.filter((id) => !conjunto.includes(id))
    : Array.from(new Set([...seleccion, ...conjunto]));
}
