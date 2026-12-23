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
}

export const esSena = (d: Pick<DatosCobro, 'monto' | 'precio_total'>) => d.precio_total > d.monto;

const hhmm = (hora: string) => hora.substring(0, 5);
const fechaLegible = (fecha: string) => fecha.split('-').reverse().join('-');
export const pesos = (n: number) => '$' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

export function descripcionReserva(d: DatosCobro): string {
  const concepto = `${esSena(d) ? 'Seña de reserva' : 'Reserva'} - ${d.recurso}`;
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
        title: `${esSena(d) ? 'Seña de reserva - ' : 'Reserva de '}${d.recurso}`,
        description: descripcionReserva(d),
        category_id: d.turno ? 'reserva_espacio' : 'reserva_cancha',
        quantity: 1,
        currency_id: 'ARS',
        unit_price: d.monto,
      },
    ],
    payer: { name: d.cliente.nombre, surname: d.cliente.apellido ?? '' },
    external_reference: `reserva_${d.id_reserva}`,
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
        `🏷️ *Saldo a abonar en la sede:* ${pesos(d.precio_total - d.monto)}`,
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
      ? '❗ *Recordá* que la seña *NO* es *reembolsable* en caso de cancelar la reserva. El saldo se abona en el predio con una persona del equipo.'
      : '❗ *Recordá* que el pago *NO* es *reembolsable* en caso de cancelar la reserva.',
  ].join('\n');
}

// Qué hacer con un aviso de pago cuando la reserva ya tiene un pago aprobado.
// Se guarda un solo pago por reserva, así que un segundo pago no puede pisar al primero.
export function decidirAvisoDePago(
  aprobado: { mp_id: string | null } | null,
  entrante: { mp_id?: string | null; estado_pago: string }
): "registrar" | "ignorar" | "duplicado" {
  if (!aprobado) return "registrar";
  // Cambios del mismo pago (reintento del aviso, devolución) se registran como siempre.
  if (entrante.mp_id && aprobado.mp_id && String(entrante.mp_id) === String(aprobado.mp_id)) return "registrar";
  return entrante.estado_pago === "aprobado" ? "duplicado" : "ignorar";
}
