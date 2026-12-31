// Filtros de la pantalla de Reservas. Funciones puras, sin imports con
// alias (@/), para poder probarlas con `node --test` (ver tests/).
// Las fechas son siempre texto 'YYYY-MM-DD' y se calculan en UTC para que la
// zona horaria del navegador no corra un día.

export type Periodo = 'dia' | 'semana' | 'mes' | 'rango';

export type Espacio =
  | 'todos'
  | 'PADEL'
  | 'turnos'
  | 'SALON_GRANDE'
  | 'SALON_CHICO'
  | 'QUINCHO';

export const ESPACIOS: { valor: Espacio; etiqueta: string }[] = [
  { valor: 'todos', etiqueta: 'Todos' },
  { valor: 'PADEL', etiqueta: 'Pádel' },
  { valor: 'turnos', etiqueta: 'Salones y Quinchos' },
  { valor: 'SALON_GRANDE', etiqueta: 'Salón Grande' },
  { valor: 'SALON_CHICO', etiqueta: 'Salón Chico' },
  { valor: 'QUINCHO', etiqueta: 'Quinchos' },
];

export interface ReservaFiltrable {
  senada?: boolean;
  id_reserva: number;
  fecha_reserva?: string;
  fecha?: string;
  hora_inicio: string;
  estado_reserva: string;
  id_turno?: number | null;
  categoria_codigo?: string | null;
}

export interface Rango {
  desde: string;
  hasta: string;
}

const aDate = (f: string) => new Date(`${f}T00:00:00Z`);
const aTexto = (d: Date) => d.toISOString().slice(0, 10);

export const fechaDe = (r: ReservaFiltrable) => r.fecha_reserva || r.fecha || '';

export function sumarDias(fecha: string, dias: number): string {
  const d = aDate(fecha);
  d.setUTCDate(d.getUTCDate() + dias);
  return aTexto(d);
}

// Rango que abarca el período que contiene a `fecha`. La semana va de lunes a domingo.
export function rangoDePeriodo(periodo: Exclude<Periodo, 'rango'>, fecha: string): Rango {
  if (periodo === 'dia') return { desde: fecha, hasta: fecha };

  const d = aDate(fecha);

  if (periodo === 'semana') {
    const desde = sumarDias(fecha, -((d.getUTCDay() + 6) % 7));
    return { desde, hasta: sumarDias(desde, 6) };
  }

  return {
    desde: aTexto(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))),
    hasta: aTexto(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0))),
  };
}

// Fecha de referencia del período anterior (-1) o siguiente (+1).
export function moverPeriodo(periodo: Exclude<Periodo, 'rango'>, fecha: string, paso: 1 | -1): string {
  if (periodo === 'dia') return sumarDias(fecha, paso);
  if (periodo === 'semana') return sumarDias(fecha, 7 * paso);

  const d = aDate(fecha);
  // Siempre el día 1, para que 31/01 + 1 mes no salte a marzo.
  return aTexto(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + paso, 1)));
}

// Si las fechas del rango vienen invertidas, se ordenan.
export function ordenarRango({ desde, hasta }: Rango): Rango {
  return desde <= hasta ? { desde, hasta } : { desde: hasta, hasta: desde };
}

export function coincideEspacio(r: ReservaFiltrable, espacio: Espacio): boolean {
  if (espacio === 'todos') return true;
  // Pádel se reserva por horario; salones y quinchos, por turno.
  if (espacio === 'PADEL') return r.id_turno == null;
  if (espacio === 'turnos') return r.id_turno != null;
  return r.id_turno != null && r.categoria_codigo === espacio;
}

export function filtrarReservas<T extends ReservaFiltrable>(
  reservas: T[],
  { rango, espacio, estado }: { rango: Rango; espacio: Espacio; estado: string }
): T[] {
  return reservas
    .filter((r) => {
      const fecha = fechaDe(r);
      return (
        fecha >= rango.desde &&
        fecha <= rango.hasta &&
        (estado === 'todos' || (r.senada ? 'senada' : r.estado_reserva) === estado) &&
        coincideEspacio(r, espacio)
      );
    })
    .sort(
      (a, b) =>
        fechaDe(a).localeCompare(fechaDe(b)) ||
        a.hora_inicio.localeCompare(b.hora_inicio) ||
        a.id_reserva - b.id_reserva
    );
}
