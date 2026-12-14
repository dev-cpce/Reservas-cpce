'use client';

import { useState, useEffect, useCallback } from 'react';
import { RecursoBloqueo, Recurso } from '@/types';
import type { GrupoBloqueo } from '@/lib/bloqueos-agrupados';
import { PlusIcon } from '@heroicons/react/24/outline';
import BloqueoForm from '@/components/bloqueos/BloqueoForm';
import BloqueosList from '@/components/bloqueos/BloqueosList';
import notifications from '@/lib/notifications';

import {
  obtenerBloqueos,
  crearBloqueosMultiples,
  actualizarBloqueosGrupo,
  eliminarBloqueosGrupo,
  cambiarEstadoBloqueosGrupo
} from '@/app/api/recurso-bloqueo/actions';

import { obtenerRecursosDisponibles } from '@/app/api/reservas/actions';

import {
  obtenerPermisosBloqueos
} from '@/app/api/recurso-bloqueo/permissions';

export default function BloqueosPage() {
  const [bloqueos, setBloqueos] = useState<RecursoBloqueo[]>([]);
  const [recursos, setRecursos] = useState<Recurso[]>([]);
  // Bloqueo en edición, con todos sus recursos.
  const [grupoEditando, setGrupoEditando] =
    useState<GrupoBloqueo | undefined>(undefined);
  const [mostrarFormulario, setMostrarFormulario] =
    useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const [permisos, setPermisos] = useState({
    puedeCrear: false,
    puedeEditar: false,
    puedeEliminar: false
  });

  // Cargar permisos del usuario
  const cargarPermisos = useCallback(async () => {
    try {
      const permisosUsuario =
        await obtenerPermisosBloqueos();

      setPermisos(permisosUsuario);
    } catch {
      setPermisos({
        puedeCrear: false,
        puedeEditar: false,
        puedeEliminar: false
      });
    }
  }, []);

  // Cargar datos de bloqueos y recursos
  const cargarDatos = useCallback(async () => {
    try {
      const [bloqueosData, recursosData] =
        await Promise.all([
          obtenerBloqueos(),
          obtenerRecursosDisponibles().catch(() => [])
        ]);

      setBloqueos(bloqueosData);
      setRecursos(recursosData);
    } catch {
      setErrorMessage(
        'Error al cargar los bloqueos. Intenta nuevamente.'
      );
    }
  }, []);

  useEffect(() => {
    cargarPermisos();
    cargarDatos();
  }, [cargarPermisos, cargarDatos]);

  // Manejar creación de bloqueo
  const handleCrearBloqueo = async (
    nuevos: Omit<
      RecursoBloqueo,
      'id_bloqueo' | 'created_at'
    >[]
  ) => {
    setIsLoading(true);
    setErrorMessage('');

    try {
      const creados =
        await crearBloqueosMultiples(nuevos);

      if (creados.length) {
        setBloqueos(prev => [
          ...creados,
          ...prev
        ]);
      }

      setMostrarFormulario(false);
    } catch {
      setErrorMessage(
        'Error al crear el bloqueo. Intenta nuevamente.'
      );

      notifications.error(
        'Error al crear el bloqueo'
      );
    } finally {
      setIsLoading(false);
    }
  };

  // Manejar actualización de un bloqueo (todos sus recursos)
  const handleActualizarBloqueo = async (
    datos: Omit<
      RecursoBloqueo,
      'id_bloqueo' | 'created_at'
    >[]
  ) => {
    if (!grupoEditando || datos.length === 0) return;

    setIsLoading(true);
    setErrorMessage('');

    try {
      const { id_recurso: _omitido, ...campos } = datos[0];
      void _omitido;

      await actualizarBloqueosGrupo(
        grupoEditando.ids,
        datos.map(d => d.id_recurso),
        campos
      );

      await cargarDatos();

      setGrupoEditando(undefined);
      setMostrarFormulario(false);
    } catch {
      setErrorMessage(
        'Error al actualizar el bloqueo. Intenta nuevamente.'
      );

      notifications.error(
        'Error al actualizar el bloqueo'
      );
    } finally {
      setIsLoading(false);
    }
  };

  // Manejar eliminación de un bloqueo (todos sus recursos)
  const handleEliminarBloqueo = async (
    ids: number[]
  ) => {
    setIsLoading(true);
    setErrorMessage('');

    try {
      await eliminarBloqueosGrupo(ids);

      setBloqueos(prev =>
        prev.filter(
          bloqueo =>
            !ids.includes(bloqueo.id_bloqueo)
        )
      );
    } catch {
      setErrorMessage(
        'Error al eliminar el bloqueo. Intenta nuevamente.'
      );

      notifications.error(
        'Error al eliminar el bloqueo'
      );
    } finally {
      setIsLoading(false);
    }
  };

  // Manejar cambio de estado (todos los recursos del bloqueo)
  const handleCambiarEstado = async (
    ids: number[],
    activo: boolean
  ) => {
    setIsLoading(true);
    setErrorMessage('');

    try {
      await cambiarEstadoBloqueosGrupo(
        ids,
        activo
      );

      setBloqueos(prev =>
        prev.map(item =>
          ids.includes(item.id_bloqueo)
            ? { ...item, activo }
            : item
        )
      );
    } catch {
      setErrorMessage(
        'Error al cambiar el estado del bloqueo. Intenta nuevamente.'
      );

      notifications.error(
        'Error al cambiar el estado'
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleEditarBloqueo = (
    grupo: GrupoBloqueo
  ) => {
    setGrupoEditando(grupo);
    setMostrarFormulario(true);
  };

  const handleCerrarFormulario = () => {
    setGrupoEditando(undefined);
    setMostrarFormulario(false);
  };

  const handleSubmitFormulario = async (
    data: Omit<
      RecursoBloqueo,
      'id_bloqueo' | 'created_at'
    >[]
  ) => {
    if (grupoEditando) {
      await handleActualizarBloqueo(data);
    } else {
      await handleCrearBloqueo(data);
    }
  };

  return (
    <div className="container mx-auto px-4 py-6">
      <div className="flex justify-between items-center mb-6">
        {!mostrarFormulario &&
          permisos.puedeCrear && (
            <button
              onClick={() =>
                setMostrarFormulario(true)
              }
              className="flex items-center px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
            >
              <PlusIcon className="h-5 w-5 mr-2" />
              Nuevo Bloqueo
            </button>
          )}
      </div>

      {errorMessage && (
        <div className="mb-6 p-4 bg-red-100 border-l-4 border-red-500 text-red-700">
          <p>{errorMessage}</p>
        </div>
      )}

      {isLoading && !mostrarFormulario && (
        <div className="flex justify-center items-center py-12">
          <div className="flex flex-col items-center">
            <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-500"></div>

            <p className="mt-4 text-gray-700">
              Cargando bloqueos...
            </p>
          </div>
        </div>
      )}

      {mostrarFormulario ? (
        <BloqueoForm
          grupo={grupoEditando}
          recursos={recursos}
          onSubmit={handleSubmitFormulario}
          isSubmitting={isLoading}
          onCancel={handleCerrarFormulario}
        />
      ) : (
        !isLoading && (
          <BloqueosList
            bloqueos={bloqueos}
            recursos={recursos}
            onEdit={handleEditarBloqueo}
            onDelete={handleEliminarBloqueo}
            onChangeStatus={handleCambiarEstado}
            puedeEditar={permisos.puedeEditar}
            puedeEliminar={permisos.puedeEliminar}
          />
        )
      )}
    </div>
  );
}