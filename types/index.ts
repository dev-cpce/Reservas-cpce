
// ============================================================================
// MODELO NUEVO (Paso 2 de la migración cancha -> recurso).
// Refleja las tablas `recurso`, `tarifa`, `recurso_horario` y `recurso_bloqueo`
// que ya existen en Supabase.
// ============================================================================

export interface Recurso {
    id_recurso: number;
    nombre: string;
    tipo_recurso: 'CANCHA' | 'QUINCHO' | 'SALON' | 'PILETA' | 'OTRO';
    deporte: 'PADEL' | 'FUTBOL' | 'TENIS' | 'BASQUET' | 'OTRO' | null;
    capacidad: number | null;
    estado: 'DISPONIBLE' | 'MANTENIMIENTO' | 'FUERA_SERVICIO';
    descripcion: string | null;
    activo: boolean;
    // Categoría (Pádel, Salón Grande, Salón Chico, Quincho). NULL en recursos sin categoría.
    id_categoria?: number | null;
    created_at: string;
    updated_at: string;
}

export interface Tarifa {
    id_tarifa: number;
    id_recurso: number;
    tipo_cliente: 'SOCIO' | 'NO_SOCIO';
    duracion_minutos: number;
    precio: number;
    vigente_desde: string | null;
    vigente_hasta: string | null;
    activo: boolean;
    created_at: string;
    updated_at: string;
}

export interface RecursoHorario {
    id_horario: number;
    id_recurso: number;
    dia_semana: number;
    hora_apertura: string;
    hora_cierre: string;
    activo: boolean;
    created_at: string;
    updated_at: string;
}

export interface RecursoBloqueo {
    id_bloqueo: number;
    id_recurso: number;
    fecha: string;
    fecha_fin: string;
    hora_inicio: string;
    hora_fin: string;
    motivo: string | null;
    activo: boolean;
    created_at: string;
}

export interface Cliente {
    id_cliente: number;
    nombre: string;
    apellido: string;
    telefono?: string;
    email?: string;
    fecha_registro?: string;
    created_at?: string;
    // Nuevo (Paso 2): distingue socio / no socio para el cálculo de tarifas.
    tipo_cliente?: 'SOCIO' | 'NO_SOCIO';
    // Nuevo: número de matrícula y letra del socio (CPCE).
    nro_matricula?: string | null;
    letra?: string | null;
}

export interface Reserva {
    id_reserva: number;
    fecha_reserva: string;
    hora_inicio: string;
    hora_fin: string;
    estado_reserva: string;
    id_cliente: number;
    costo_reserva: number;
    created_at?: string;

    // Snapshot de precio (calculado por la base): costo_reserva = costo_base - monto_descuento.
    costo_base?: number | null;
    monto_descuento?: number | null;
    id_descuento?: number | null;
    id_voucher?: number | null;

    id_recurso?: number | null;
    recurso?: Recurso;
    duracion_minutos?: number | null;

    // Reservas por turno (Salón Grande / Salón Chico / Quinchos).
    id_turno?: number | null;
    categoria_codigo?: string | null;
    costo_adicionales?: number | null;
    // Precio completo del servicio. costo_reserva es lo cobrado online (seña o total).
    precio_total?: number | null;
    inicio_local?: string | null;
    fin_local?: string | null;
    turno?: { id_turno: number; nombre: string } | null;
    adicionales?: { codigo: string; nombre: string; cantidad: number; subtotal: number }[];
    fecha_expiracion_pago?: string | null;
    tiene_pago_aprobado?: boolean;
    monto_pagado?: number;
    saldo_pendiente?: number;
    // Confirmada que todavía debe saldo (salones).
    senada?: boolean;
    recordatorio_saldo_enviado_at?: string | null;

    costo_total?: number;
    observaciones?: string;
    cliente?: Cliente;
    fecha?: string;
    cliente_id?: number;
}

export interface Pago {
    id_pago: number;
    id_reserva: number;
    concepto?: 'sena' | 'saldo' | 'total' | null;
    monto: number;
    estado_pago: 'aprobado' | 'pendiente' | 'cancelado' | 'desconocido';
    mp_id?: string | null;
    fecha_pago: string;
    reserva?: Reserva;
}

// Nuevo (Paso 3): payload para crear/actualizar una reserva ya migrada al modelo
// de recurso. No incluye hora_fin/costo_reserva porque se calculan en el servidor.
export interface NuevaReservaRecursoInput {
    id_cliente: number;
    id_recurso: number;
    fecha_reserva: string;
    hora_inicio: string;
    duracion_minutos: number;
}

// Resultado de public.calcular_precio_reserva (única fuente de cálculo de precio/descuento).
export interface PrecioReserva {
    costo_base: number;
    monto_descuento: number;
    costo_final: number;
    id_descuento: number | null;
    descuento_nombre: string | null;
    porcentaje_descuento: number;
    tipo_cliente: 'SOCIO' | 'NO_SOCIO';
}

export interface OpcionesCancelacionReserva {
    // Solo reservas con voucher: true = el turno cuenta como usado y no devuelve el cupo.
    consumirCupoVoucher?: boolean;
    motivo?: string;
    // Liberar una señada impaga: se vuelve a verificar que el saldo siga pendiente.
    liberarSenada?: boolean;
}


export interface DashboardStats {
    totalReservations: number;
    activeReservations: number;
    totalIncome: number;
}