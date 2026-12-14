// Tipos del modelo de reservas por turno (Salón Grande, Salón Chico y Quinchos).
// Reflejan las respuestas de las funciones SQL de la Fase 2.

export interface AdicionalSolicitado {
  codigo: string;
  cantidad: number;
}

export interface TurnoCatalogo {
  id_turno: number;
  codigo: string;
  nombre: string;
  hora_inicio: string; // HH:MM
  hora_fin: string; // HH:MM
  fin_dia_siguiente: boolean;
}

export interface AdicionalDisponible {
  codigo: string;
  nombre: string;
  precio: number;
  cantidad_maxima: number;
  personas_por_unidad: number | null;
}

export interface CategoriaTurno {
  codigo: string;
  nombre: string;
  capacidad: number;
  acceso: 'TODOS' | 'SOLO_SOCIOS';
  asignacion_automatica: boolean;
  // Seña no reembolsable que se cobra online (el saldo se abona en el predio). null = se cobra el total.
  monto_sena?: number | null;
}

export interface TurnoDisponibilidad extends TurnoCatalogo {
  disponible: boolean;
  unidades_disponibles: number;
  motivo: string | null;
}

export interface DisponibilidadTurnos {
  fecha: string;
  categoria: CategoriaTurno;
  tarifa: {
    tipo_cliente: 'SOCIO' | 'NO_SOCIO';
    precio: number;
    monto_sena?: number | null;
    monto_a_pagar?: number;
  } | null;
  turnos: TurnoDisponibilidad[];
  adicionales: AdicionalDisponible[];
}

export interface PrecioTurno {
  id_categoria: number;
  categoria: string;
  tipo_cliente: 'SOCIO' | 'NO_SOCIO';
  costo_base: number;
  adicionales: {
    id_adicional: number;
    codigo: string;
    nombre: string;
    cantidad: number;
    precio_unitario: number;
    subtotal: number;
  }[];
  costo_adicionales: number;
  monto_descuento: number;
  // Precio completo del servicio (tarifa + adicionales).
  costo_final: number;
  // Seña configurada para la categoría (null = se cobra el total).
  monto_sena: number | null;
  // Lo que se cobra online (la seña, nunca más que el total, o el total si no hay seña).
  monto_a_pagar: number;
  // Lo que se abona en el predio.
  saldo: number;
  es_sena: boolean;
}

export interface NuevaReservaTurnoInput {
  id_cliente: number;
  categoria: string;
  fecha_reserva: string;
  id_turno: number;
  adicionales?: AdicionalSolicitado[];
  // Solo administración: fuerza una unidad concreta (el bot nunca lo envía).
  id_recurso?: number | null;
}

export interface ReservaTurnoCreada {
  id_reserva: number;
  estado_reserva: string;
  id_recurso: number;
  recurso_nombre: string;
  // Lo que se cobra online (seña o total).
  costo_reserva: number;
  precio_total?: number;
  saldo?: number;
  es_sena?: boolean;
  requiere_pago: boolean;
  fecha_expiracion_pago: string | null;
}

// ---------------------------------------------------------------------------
// Administración del catálogo (panel)
// ---------------------------------------------------------------------------
export interface CategoriaAdmin {
  id_categoria: number;
  codigo: string;
  nombre: string;
  modo_reserva: 'DURACION' | 'TURNO';
  acceso: 'TODOS' | 'SOLO_SOCIOS';
  capacidad: number;
  una_reserva_diaria: boolean;
  asignacion_automatica: boolean;
  monto_sena: number | null;
  activo: boolean;
  unidades: number;
}

export interface TurnoAdmin {
  id_turno: number;
  codigo: string;
  nombre: string;
  hora_inicio: string; // HH:MM
  hora_fin: string; // HH:MM
  fin_dia_siguiente: boolean;
  orden: number;
  activo: boolean;
}

export interface TurnoInput {
  nombre: string;
  hora_inicio: string; // HH:MM
  hora_fin: string; // HH:MM
  orden?: number;
  activo?: boolean;
}

export interface TarifaCategoriaAdmin {
  id_tarifa_categoria: number;
  id_categoria: number;
  tipo_cliente: 'SOCIO' | 'NO_SOCIO';
  precio: number;
  activo: boolean;
}

export interface AdicionalAdmin {
  id_adicional: number;
  codigo: string;
  nombre: string;
  descripcion: string | null;
  precio: number;
  personas_por_unidad: number | null;
  activo: boolean;
}

export interface AdicionalInput {
  nombre: string;
  descripcion?: string | null;
  precio: number;
  personas_por_unidad?: number | null;
  activo?: boolean;
}

export interface AdicionalCategoriaAdmin {
  id_adicional_categoria: number;
  id_adicional: number;
  id_categoria: number;
  disponible: boolean;
  cantidad_maxima: number;
}

export interface CatalogoAdmin {
  categorias: CategoriaAdmin[];
  turnos: TurnoAdmin[];
  tarifas: TarifaCategoriaAdmin[];
  adicionales: AdicionalAdmin[];
  adicionalesCategoria: AdicionalCategoriaAdmin[];
}

// Reservas por turno en el listado del panel.
export interface ReservaTurnoInfo {
  turno: { id_turno: number; nombre: string } | null;
  adicionales: { codigo: string; nombre: string; cantidad: number; subtotal: number }[];
}

// Resultado de las acciones de servidor de reservas por turno. Los errores de negocio
// (por ejemplo, cliente no socio) se devuelven como datos: en producción Next.js oculta el
// mensaje de las excepciones lanzadas desde una server action.
export type ResultadoTurno<T> = { ok: true; data: T } | { ok: false; message: string };

// ---------------------------------------------------------------------------
// Tarifas de Pádel (importe por cancha, tipo de cliente y duración)
// ---------------------------------------------------------------------------
export interface CanchaPadelAdmin {
  id_recurso: number;
  nombre: string;
  // Clave "SOCIO_90", "NO_SOCIO_120", etc. null = sin tarifa vigente.
  precios: Record<string, number | null>;
}

export interface TarifasPadelAdmin {
  canchas: CanchaPadelAdmin[];
  // Tarifas con vigencia futura (esta pantalla no las modifica).
  futuras: number;
}
