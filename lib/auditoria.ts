// Textos de la pantalla de Auditoría: convierte filas guardadas en frases legibles.
import type {
  AccionAuditoria,
  DatosFila,
  NombresAuditoria,
  RegistroAuditoria,
} from '../types/auditoria';

export const SECCIONES: Record<string, string> = {
  reserva: 'Reservas',
  pago: 'Pagos',
  cliente: 'Clientes',
  recurso: 'Recursos',
  recurso_horario: 'Horarios de recursos',
  recurso_bloqueo: 'Bloqueos',
  recurso_categoria: 'Categorías de recursos',
  descuento: 'Descuentos',
  voucher: 'Vouchers',
  turno_catalogo: 'Turnos',
  adicional: 'Adicionales',
  adicional_categoria: 'Precios de adicionales',
  tarifa: 'Tarifas de Pádel',
  tarifa_categoria: 'Tarifas por categoría',
  perfiles: 'Usuarios',
};

const OBJETOS: Record<string, string> = {
  reserva: 'la reserva',
  pago: 'el pago',
  cliente: 'el cliente',
  recurso: 'el recurso',
  recurso_horario: 'el horario',
  recurso_bloqueo: 'el bloqueo',
  recurso_categoria: 'la categoría de recurso',
  descuento: 'el descuento',
  voucher: 'el voucher',
  turno_catalogo: 'el turno',
  adicional: 'el adicional',
  adicional_categoria: 'el precio de adicional',
  tarifa: 'la tarifa',
  tarifa_categoria: 'la tarifa',
  perfiles: 'el usuario',
};

export const ACCIONES: Record<AccionAuditoria, string> = {
  crear: 'Creó',
  modificar: 'Modificó',
  cancelar: 'Canceló',
  eliminar: 'Eliminó',
};

const texto = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

function fechaCorta(v: unknown): string {
  const [, , mes, dia] = /^(\d{4})-(\d{2})-(\d{2})/.exec(texto(v)) ?? [];
  return dia ? `${dia}/${mes}` : '';
}

// Acepta "19:00:00" y "2026-12-20T19:00:00".
function hora(v: unknown): string {
  return /(?:^|[T ])(\d{2}:\d{2})/.exec(texto(v))?.[1] ?? '';
}

function detalle(tabla: string, fila: DatosFila, nombres: NombresAuditoria): string[] {
  const recurso = fila.id_recurso != null ? nombres.recursos[String(fila.id_recurso)] : undefined;
  const cliente = fila.id_cliente != null ? nombres.clientes[String(fila.id_cliente)] : undefined;
  const nombreCompleto = [texto(fila.nombre), texto(fila.apellido)].filter(Boolean).join(' ');
  const monto = fila.monto != null ? `$${Number(fila.monto).toLocaleString('es-AR')}` : '';

  switch (tabla) {
    case 'reserva':
      return [cliente ?? '', recurso ?? '', `${fechaCorta(fila.fecha_reserva)} ${hora(fila.hora_inicio)}`.trim()];
    case 'pago':
      return [fila.id_reserva != null ? `reserva #${fila.id_reserva}` : '', monto, texto(fila.estado_pago)];
    case 'recurso_bloqueo':
      return [recurso ?? '', `${fechaCorta(fila.fecha)} ${hora(fila.hora_inicio)}`.trim(), texto(fila.motivo)];
    default:
      return [nombreCompleto || texto(fila.codigo), recurso ?? ''];
  }
}

/** Ej.: "Canceló la reserva #12 (Ana Paz, Pádel 1, 20/12 19:00)". */
export function describirRegistro(r: RegistroAuditoria, nombres: NombresAuditoria): string {
  const fila = r.datos_despues ?? r.datos_antes ?? {};
  const objeto = OBJETOS[r.tabla] ?? r.tabla;
  const numero = r.registro_id && /^\d+$/.test(r.registro_id) ? ` #${r.registro_id}` : '';
  const partes = detalle(r.tabla, fila, nombres).filter(Boolean);
  const extra = partes.length ? ` (${partes.join(', ')})` : '';
  return `${ACCIONES[r.accion]} ${objeto}${numero}${extra}`;
}

export interface CambioCampo {
  campo: string;
  antes: string;
  despues: string;
}

function mostrar(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

/** En una modificación, solo lo que cambió; en un alta o baja, la fila completa. */
export function camposCambiados(r: RegistroAuditoria): CambioCampo[] {
  const antes = r.datos_antes ?? {};
  const despues = r.datos_despues ?? {};
  const esCambio = r.datos_antes !== null && r.datos_despues !== null;

  return Array.from(new Set([...Object.keys(antes), ...Object.keys(despues)]))
    .filter((campo) => campo !== 'updated_at')
    .filter((campo) => !esCambio || JSON.stringify(antes[campo]) !== JSON.stringify(despues[campo]))
    .map((campo) => ({ campo, antes: mostrar(antes[campo]), despues: mostrar(despues[campo]) }));
}
