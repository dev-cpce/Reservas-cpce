export interface DashboardStats {
  reservasConfirmadas: number;
  reservasPendientes: number;
  totalRecursos: number;
  recursosDisponibles: number;
  ingresosDiarios: number;
  ingresosMensuales: number;
  totalReservasMensuales: number;
  clientesActivos: number;
}

export interface ReservaPorHorario {
  hora: string;
  cantidad: number;
}

export interface ReservaPorDia {
  dia: string;
  cantidad: number;
}

// Nuevo (modelo recurso): usado por el Dashboard migrado. Slots de 30 min.
// Estado de un turno (salones y quinchos) para una fecha puntual.
export interface TurnoEstadoDashboard {
  id_turno: number;
  nombre: string;
  hora_inicio: string;
  hora_fin: string;
  fin_dia_siguiente: boolean;
  // DISPONIBLE: se puede reservar. OCUPADO: reserva vigente o bloqueo. NO_DISPONIBLE: la unidad ya está reservada ese día en otro turno. PASADO: el turno ya comenzó.
  estado: 'DISPONIBLE' | 'OCUPADO' | 'NO_DISPONIBLE' | 'PASADO';
  motivo?: string | null;
}

export interface RecursoHorarioDisponible {
  id_recurso: number;
  nombre: string;
  tipo_recurso: string;
  deporte: string | null;
  capacidad: number | null;
  estado: string;
  activo: boolean;
  horaApertura: string | null;
  horaCierre: string | null;
  horariosOcupados: string[]; // Rangos completos como "10:00-11:30"
  horariosDisponibles: string[]; // Slots de 30 min como "10:00"
  horariosPasados: string[];
  enMantenimiento: boolean;
  totalHorariosHoy: number;
  // Solo para recursos de categorías por turno (salones y quinchos).
  porTurno?: boolean;
  turnos?: TurnoEstadoDashboard[];
}

// Disponibilidad de un recurso para un día puntual (usado en el modal de 7 días).
export interface DiaDisponibilidadRecurso {
  fecha: string;
  horaApertura: string | null;
  horaCierre: string | null;
  horariosDisponibles: string[];
  horariosOcupados: string[];
  turnos?: TurnoEstadoDashboard[];
}
