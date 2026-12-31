// Desglose de señas y saldos para Reportes. Funciones puras (ver tests/).

export interface PagoReporte {
  id_reserva: number;
  concepto?: string | null;
  monto: number | string | null;
}

export interface ReservaConSena {
  id_reserva: number;
  estado_reserva: string;
  precio_total: number | string | null;
}

export interface ImportesSenaSaldo {
  total: number;
  sena: number;
  saldo: number;
  // null = reserva cancelada: el saldo no se cobra.
  pendiente: number | null;
}

export function etiquetaConcepto(concepto?: string | null): 'Seña' | 'Saldo' | 'Total' {
  return concepto === 'sena' ? 'Seña' : concepto === 'saldo' ? 'Saldo' : 'Total';
}

export function totalesPorConcepto(pagos: PagoReporte[]) {
  const totales = { sena: 0, saldo: 0, completo: 0 };
  for (const p of pagos) {
    const clave = p.concepto === 'sena' ? 'sena' : p.concepto === 'saldo' ? 'saldo' : 'completo';
    totales[clave] += Number(p.monto) || 0;
  }
  return totales;
}

// `pagos` son TODOS los aprobados de la reserva, también los de fuera del período,
// para no mostrar como pendiente un saldo cobrado otro día.
export function importesSenaSaldo(reserva: ReservaConSena, pagos: PagoReporte[]): ImportesSenaSaldo {
  const propios = pagos.filter((p) => p.id_reserva === reserva.id_reserva);
  const { sena, saldo, completo } = totalesPorConcepto(propios);
  const total = Number(reserva.precio_total) || sena + saldo + completo;
  return {
    total,
    sena,
    saldo,
    pendiente:
      reserva.estado_reserva === 'cancelada' ? null : Math.max(total - sena - saldo - completo, 0),
  };
}
