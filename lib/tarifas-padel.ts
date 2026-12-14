// Tarifas de Pádel (tabla `tarifa`): qué fila está vigente y qué hay que guardar.
// Funciones puras, sin imports con alias (@/), para probarlas con `node --test`.
// La regla de "vigente" replica calcular_precio_reserva (Supabase): activa, dentro de
// vigente_desde / vigente_hasta, y si hay varias gana la de vigente_desde más reciente
// y, a igual fecha, la de id más alto.

export type TipoCliente = 'SOCIO' | 'NO_SOCIO';

export const DURACIONES_PADEL = [90, 120] as const;
export const TIPOS_CLIENTE: { valor: TipoCliente; etiqueta: string }[] = [
  { valor: 'SOCIO', etiqueta: 'Socios' },
  { valor: 'NO_SOCIO', etiqueta: 'No socios' },
];

export interface TarifaFila {
  id_tarifa: number;
  id_recurso: number;
  tipo_cliente: string;
  duracion_minutos: number;
  precio: number | string;
  vigente_desde: string | null;
  vigente_hasta: string | null;
  activo: boolean;
}

export interface CambioTarifa {
  id_recurso: number;
  tipo_cliente: TipoCliente;
  duracion_minutos: number;
  precio: number;
}

export const claveCelda = (tipo: string, duracion: number) => `${tipo}_${duracion}`;

const vigenteHoy = (t: TarifaFila, hoy: string) =>
  t.activo && (!t.vigente_desde || t.vigente_desde <= hoy) && (!t.vigente_hasta || t.vigente_hasta >= hoy);

// La tarifa que hoy aplicaría la base para esa cancha, tipo de cliente y duración.
export function tarifaVigente(
  filas: TarifaFila[],
  { id_recurso, tipo_cliente, duracion_minutos }: { id_recurso: number; tipo_cliente: string; duracion_minutos: number },
  hoy: string
): TarifaFila | null {
  const candidatas = filas.filter(
    (t) =>
      t.id_recurso === id_recurso &&
      t.tipo_cliente === tipo_cliente &&
      Number(t.duracion_minutos) === duracion_minutos &&
      vigenteHoy(t, hoy)
  );

  candidatas.sort((a, b) => {
    // vigente_desde DESC con NULL al final, y después id_tarifa DESC.
    if (a.vigente_desde !== b.vigente_desde) {
      if (a.vigente_desde == null) return 1;
      if (b.vigente_desde == null) return -1;
      return a.vigente_desde < b.vigente_desde ? 1 : -1;
    }
    return b.id_tarifa - a.id_tarifa;
  });

  return candidatas[0] ?? null;
}

// Precios vigentes por cancha: { 'SOCIO_90': 35000, 'SOCIO_120': 45000, ... } (null = sin tarifa).
export function preciosVigentes(filas: TarifaFila[], idRecurso: number, hoy: string): Record<string, number | null> {
  const precios: Record<string, number | null> = {};
  for (const { valor } of TIPOS_CLIENTE) {
    for (const duracion of DURACIONES_PADEL) {
      const fila = tarifaVigente(filas, { id_recurso: idRecurso, tipo_cliente: valor, duracion_minutos: duracion }, hoy);
      precios[claveCelda(valor, duracion)] = fila ? Number(fila.precio) : null;
    }
  }
  return precios;
}

// Tarifas activas con vigencia futura: esta pantalla no las modifica.
export const contarTarifasFuturas = (filas: TarifaFila[], hoy: string) =>
  filas.filter((t) => t.activo && t.vigente_desde != null && t.vigente_desde > hoy).length;

// Qué hay que hacer en la base para llegar a los precios pedidos:
// actualizar la fila vigente, o crear una (sin fechas) si esa combinación no tenía tarifa.
export function planificarCambios(filas: TarifaFila[], cambios: CambioTarifa[], hoy: string) {
  const actualizar: { id_tarifa: number; precio: number; anterior: number; cambio: CambioTarifa }[] = [];
  const insertar: CambioTarifa[] = [];
  let sinCambio = 0;

  for (const cambio of cambios) {
    const fila = tarifaVigente(filas, cambio, hoy);
    if (!fila) insertar.push(cambio);
    else if (Number(fila.precio) === cambio.precio) sinCambio++;
    else actualizar.push({ id_tarifa: fila.id_tarifa, precio: cambio.precio, anterior: Number(fila.precio), cambio });
  }

  return { actualizar, insertar, sinCambio };
}
