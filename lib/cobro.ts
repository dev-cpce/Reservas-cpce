// Cobro de reservas creadas desde el panel: preferencia de Mercado Pago (con el mismo
// formato que arma n8n, para que su webhook la procese igual) y texto para el cliente.
// Funciones puras, sin dependencias, para poder probarlas.

export interface DatosCobro {
  id_reserva: number;
  fecha_reserva: string; // YYYY-MM-DD
  hora_inicio: string;
  hora_fin: string;
  recurso: string;
  turno: string | null; // nombre del turno (salones y quinchos)
  adicionales: { nombre: string; cantidad: number }[];
  monto: number; // lo que se cobra online (seña o total)
  precio_total: number;
  cliente: { nombre: string; apellido: string | null; chat_id: string | null };
  esSaldo?: boolean; // monto es lo que falta cobrar de un salón señado
}

export const esSena = (d: Pick<DatosCobro, 'monto' | 'precio_total'>) => d.precio_total > d.monto;

const hhmm = (hora: string) => hora.substring(0, 5);
const fechaLegible = (fecha: string) => fecha.split('-').reverse().join('-');
export const pesos = (n: number) => '$' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

export function descripcionReserva(d: DatosCobro): string {
  const tipo = d.esSaldo ? 'Saldo de reserva' : esSena(d) ? 'Seña de reserva' : 'Reserva';
  const concepto = `${tipo} - ${d.recurso}`;
  const fecha = fechaLegible(d.fecha_reserva);
  if (!d.turno) return `${concepto} para el ${fecha} de ${hhmm(d.hora_inicio)} a ${hhmm(d.hora_fin)}`;

  const extras = d.adicionales.map((a) => `${a.nombre} x${a.cantidad}`).join(', ');
  return `${concepto} para el ${fecha} - ${d.turno} (${hhmm(d.hora_inicio)} a ${hhmm(d.hora_fin)})` +
    (extras ? ` + ${extras}` : '');
}

// La preferencia vence un poco antes que la reserva, para que nadie pague un turno ya liberado.
export const MARGEN_VENCIMIENTO_MS = 15_000;

export function armarPreferencia(d: DatosCobro, notificationUrl: string, desde: Date, hasta: Date) {
  return {
    items: [
      {
        // n8n toma de acá el id de la reserva y el monto al registrar el pago.
        id: String(d.id_reserva),
        title: `${d.esSaldo ? 'Saldo de reserva - ' : esSena(d) ? 'Seña de reserva - ' : 'Reserva de '}${d.recurso}`,
        description: descripcionReserva(d),
        category_id: d.turno ? 'reserva_espacio' : 'reserva_cancha',
        quantity: 1,
        currency_id: 'ARS',
        unit_price: d.monto,
      },
    ],
    payer: { name: d.cliente.nombre, surname: d.cliente.apellido ?? '' },
    // n8n distingue el pago del saldo por este prefijo.
    external_reference: `${d.esSaldo ? 'saldo' : 'reserva'}_${d.id_reserva}`,
    notification_url: notificationUrl,
    metadata: { chat_id: d.cliente.chat_id ?? '' },
    expires: true,
    expiration_date_from: desde.toISOString(),
    expiration_date_to: hasta.toISOString(),
  };
}

export function armarMensajeCobro(d: DatosCobro, link: string, minutos: number): string {
  const sena = esSena(d);
  const importes = sena
    ? [
        `💰 *Seña a pagar ahora:* ${pesos(d.monto)}`,
        `🧾 *Total del servicio:* ${pesos(d.precio_total)}`,
        `🏷️ *Saldo a abonar antes del evento:* ${pesos(d.precio_total - d.monto)}`,
      ]
    : [`💰 *Importe:* ${pesos(d.monto)}`];

  return [
    `Para confirmar la reserva necesitamos el pago${sena ? ' de la *seña*' : ''}.`,
    '',
    `ℹ *Descripción:* ${descripcionReserva(d)}`,
    ...importes,
    '',
    '',
    `Podés ${sena ? 'pagar la seña' : 'realizarlo'} mediante el siguiente link (⏳ vence en ${minutos} ${minutos === 1 ? 'minuto' : 'minutos'}):`,
    '',
    link,
    '',
    sena
      ? `❗ *Recordá* que la seña *NO* es *reembolsable* en caso de cancelar la reserva. ${HORAS_ANTES_SALDO} horas antes de tu reserva te enviaremos un recordatorio para abonar el saldo y confirmarla.`
      : '❗ *Recordá* que el pago *NO* es *reembolsable* en caso de cancelar la reserva.',
  ].join('\n');
}

export const HORAS_ANTES_SALDO = 72;

// Con menos anticipación que el plazo del saldo no tiene sentido señar: se cobra el total.
// La hora de la reserva es local (Argentina, UTC-3 todo el año).
export function correspondeCobrarTotal(fecha: string, horaInicio: string, ahora: Date = new Date()): boolean {
  const inicio = new Date(`${fecha}T${horaInicio.substring(0, 5)}:00-03:00`).getTime();
  return inicio - ahora.getTime() < HORAS_ANTES_SALDO * 60 * 60 * 1000;
}

export interface FilaRecordatorioSaldo {
  id_reserva: number;
  chat_id: string;
  nombre: string;
  espacio: string;
  turno: string;
  fecha: string;
  hora_inicio: string;
  hora_fin: string;
  saldo: number | string;
}

// En el mismo orden que {{1}}..{{5}} de la plantilla recordatorio_saldo_salon.
export const variablesRecordatorio = (f: FilaRecordatorioSaldo): string[] => [
  f.nombre,
  f.espacio,
  f.fecha.split('-').reverse().join('/'),
  `${f.turno} (${hhmm(f.hora_inicio)} a ${hhmm(f.hora_fin)})`,
  pesos(Number(f.saldo)),
];

// El link del saldo no retiene ningún turno (la fecha ya está señada), así que dura más.
export const HORAS_LINK_SALDO = 24;

export function armarMensajeSaldo(d: DatosCobro, link: string): string {
  return [
    'Para confirmar tu reserva falta abonar el *saldo*.',
    '',
    `ℹ *Descripción:* ${descripcionReserva(d)}`,
    `🧾 *Total del servicio:* ${pesos(d.precio_total)}`,
    `✅ *Ya abonado:* ${pesos(d.precio_total - d.monto)}`,
    `💰 *Saldo a pagar:* ${pesos(d.monto)}`,
    '',
    `Podés pagarlo con este link (⏳ vence en ${HORAS_LINK_SALDO} horas):`,
    '',
    link,
  ].join('\n');
}

export type ConceptoPago = 'sena' | 'saldo' | 'total';

// El saldo se informa siempre; sin concepto se trata del pago inicial (seña o total).
export const conceptosEquivalentes = (concepto?: ConceptoPago | null): ConceptoPago[] =>
  concepto === 'saldo' ? ['saldo'] : ['sena', 'total'];

interface ReservaConImportes {
  estado_reserva: string;
  id_turno?: number | null;
  costo_reserva: number | string | null;
  precio_total?: number | string | null;
}

// Cuánto falta cobrar de un salón con seña. El resto de las reservas se paga de una vez.
export function saldoPendiente(r: ReservaConImportes, pagado: number): number {
  const total = Number(r.precio_total ?? 0);
  if (r.id_turno == null || !(total > Number(r.costo_reserva ?? 0))) return 0;
  return Math.max(total - pagado, 0);
}

// "Señada" no es un estado de la base: es una confirmada (ocupa el turno) que debe saldo.
export const estaSenada = (r: ReservaConImportes, pagado: number): boolean =>
  r.estado_reserva === 'confirmada' && saldoPendiente(r, pagado) > 0;

// Qué hacer con un aviso de pago cuando ya hay un pago aprobado del mismo concepto:
// un segundo pago no puede pisar al primero.
export function decidirAvisoDePago(
  aprobado: { mp_id: string | null } | null,
  entrante: { mp_id?: string | null; estado_pago: string }
): "registrar" | "ignorar" | "duplicado" {
  if (!aprobado) return "registrar";
  // Cambios del mismo pago (reintento del aviso, devolución) se registran como siempre.
  if (entrante.mp_id && aprobado.mp_id && String(entrante.mp_id) === String(aprobado.mp_id)) return "registrar";
  return entrante.estado_pago === "aprobado" ? "duplicado" : "ignorar";
}

// Aviso a administración: señada a la que ya se le mandó el recordatorio, o a la que le
// faltan menos de 24 h (o ya pasó) sin que se haya podido mandar. null = sin aviso.
export interface AlertaSaldo {
  recordada: boolean;
  horas: number;
}

export function alertaSaldo(
  reserva: { senada?: boolean; fecha_reserva: string; hora_inicio: string; recordatorio_saldo_enviado_at?: string | null },
  ahora: Date = new Date()
): AlertaSaldo | null {
  if (!reserva.senada) return null;
  const inicio = new Date(`${reserva.fecha_reserva}T${reserva.hora_inicio.slice(0, 5)}:00-03:00`);
  const horas = Math.floor((inicio.getTime() - ahora.getTime()) / 3_600_000);
  const recordada = reserva.recordatorio_saldo_enviado_at != null;
  return recordada || horas < 24 ? { recordada, horas } : null;
}
