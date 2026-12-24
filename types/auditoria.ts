export type AccionAuditoria = 'crear' | 'modificar' | 'cancelar' | 'eliminar';

export type OrigenAuditoria = 'web' | 'wsp' | 'sistema';

export type DatosFila = Record<string, unknown>;

export interface RegistroAuditoria {
  id: number;
  creado_en: string;
  usuario_id: string | null;
  usuario_nombre: string;
  usuario_rol: string | null;
  origen: OrigenAuditoria;
  tabla: string;
  accion: AccionAuditoria;
  registro_id: string | null;
  datos_antes: DatosFila | null;
  datos_despues: DatosFila | null;
}

export interface FiltrosAuditoria {
  /** uuid de una persona, 'wsp', 'sistema' o null (todos). */
  usuario: string | null;
  tabla: string | null;
  accion: AccionAuditoria | null;
  /** Fechas YYYY-MM-DD, inclusive. */
  desde: string | null;
  hasta: string | null;
  pagina: number;
}

export interface NombresAuditoria {
  recursos: Record<string, string>;
  clientes: Record<string, string>;
}

export interface PaginaAuditoria {
  registros: RegistroAuditoria[];
  nombres: NombresAuditoria;
  total: number;
}

export interface UsuarioAuditoria {
  usuario_id: string;
  usuario_nombre: string;
}
