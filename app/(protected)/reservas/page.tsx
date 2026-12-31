'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  Reserva,
  Cliente,
  Recurso,
  NuevaReservaRecursoInput,
  OpcionesCancelacionReserva
} from '@/types';
import { PlusIcon } from '@heroicons/react/24/outline';
import ReservaForm from '@/components/reservas/ReservaForm';
import ReservaTurnoForm from '@/components/reservas/ReservaTurnoForm';
import type { ReservaTurnoCreada } from '@/types/turnos';
import ReservasList from '@/components/reservas/ReservasList';
import notifications from '@/lib/notifications';
import CobroModal from '@/components/reservas/CobroModal';
import type { MedioCobro } from '@/components/reservas/FormaCobro';
import { generarLinkPago, registrarPagoEfectivo, registrarSaldoEfectivo } from '@/app/api/reservas/cobro';
import { useRealtimeReservas } from '@/lib/useRealtime';

// Importar las acciones del servidor
import {
  obtenerReservas,
  crearReservaRecurso,
  actualizarReservaRecurso,
  eliminarReservaRecurso,
  cambiarEstadoReserva,
  obtenerPermisosReservas,
  obtenerClientesActivos,
  obtenerRecursosPorDuracion,
} from '@/app/api/reservas/actions';

export default function ReservasPage() {
  const [reservas, setReservas] = useState<Reserva[]>([]);
  const [reservaEditando, setReservaEditando] = useState<Reserva | undefined>(
    undefined
  );
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [recursos, setRecursos] = useState<Recurso[]>([]);
  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  // 'recurso' = Pádel (hora + duración); 'turno' = Salón Grande / Salón Chico / Quinchos.
  const [tipoFormulario, setTipoFormulario] = useState<'recurso' | 'turno'>('recurso');
  const [errorMessage, setErrorMessage] = useState('');
  const [cobro, setCobro] = useState<{ idReserva: number; mensaje: string; link: string } | null>(null);

  const [permisosReservas, setPermisosReservas] = useState({
    puedeEliminar: false,
    puedeCancelar: false,
    puedeReasignar: false,
    puedeCobrarSaldo: false,
  });

  // Cargar datos al inicio
  const cargarDatos = useCallback(async () => {
    setErrorMessage('');

    try {
      // Cargar clientes, reservas, recursos y permisos
      const [
        clientesData,
        reservasData,
        recursosData,
        permisosData
      ] = await Promise.all([
        obtenerClientesActivos().catch(error => {
          setErrorMessage('Error al cargar clientes: ' + error.message);
          return [];
        }),

        obtenerReservas().catch(error => {
          setErrorMessage('Error al cargar reservas: ' + error.message);
          return [];
        }),

        obtenerRecursosPorDuracion().catch(error => {
          setErrorMessage('Error al cargar recursos: ' + error.message);
          return [];
        }),

        obtenerPermisosReservas().catch(error => {
          setErrorMessage('Error al cargar permisos: ' + error.message);

          return {
            puedeEliminar: false,
            puedeCancelar: false,
            puedeReasignar: false,
            puedeCobrarSaldo: false,
          };
        }),
      ]);

      setClientes(clientesData);
      setReservas(reservasData);
      setRecursos(recursosData);
      setPermisosReservas(permisosData);

    } catch (error) {
      setErrorMessage(
        'Error al cargar los datos: ' + (error as Error).message
      );
    }
  }, []);

  useEffect(() => {
    cargarDatos();
  }, [cargarDatos]);

  // Refresca la lista ante cualquier INSERT/UPDATE/DELETE en `reserva`
  // Incluye cambios externos a esta página, como la cancelación automática
  // por vencimiento.
  useRealtimeReservas(
    useCallback(() => {
      setTimeout(cargarDatos, 100);
    }, [cargarDatos])
  );

  // Cobro de una reserva ya creada: un fallo acá no deshace la reserva, solo se avisa.
  const cobrarReserva = async (idReserva: number, medio: MedioCobro) => {
    try {
      const resultado = medio === 'efectivo'
        ? await registrarPagoEfectivo(idReserva)
        : await generarLinkPago(idReserva);

      if (!resultado.ok) {
        setErrorMessage(`Reserva #${idReserva}: ${resultado.message}`);
        notifications.error(medio === 'efectivo' ? 'No se registró el pago' : 'No se generó el link de pago');
      } else if (!resultado.sinPago) {
        setCobro({ idReserva, mensaje: resultado.mensaje, link: resultado.link });
      } else if (medio === 'efectivo') {
        notifications.success(`Reserva #${idReserva} confirmada.`);
      }
    } catch {
      setErrorMessage(`Reserva #${idReserva}: no se pudo procesar el cobro. Revisala en la lista.`);
    }
    setReservas(await obtenerReservas());
  };

  const cobrarSaldo = async (idReserva: number, saldo: number) => {
    if (!window.confirm(`¿Registrar el cobro en efectivo del saldo de $${saldo.toFixed(2)} de la reserva #${idReserva}?`)) return;
    try {
      setErrorMessage('');
      const resultado = await registrarSaldoEfectivo(idReserva);
      if (resultado.ok) {
        notifications.success(`Reserva #${idReserva}: saldo registrado.`);
      } else {
        setErrorMessage(`Reserva #${idReserva}: ${resultado.message}`);
        notifications.error('No se registró el saldo');
      }
    } catch {
      setErrorMessage(`Reserva #${idReserva}: no se pudo registrar el saldo. Revisala en la lista.`);
    }
    // El pago no modifica la reserva, así que el tiempo real no refresca solo.
    setReservas(await obtenerReservas());
  };

  const handleSubmitReserva = async (
    datos: NuevaReservaRecursoInput,
    medioCobro: MedioCobro
  ) => {
    let idCreada: number | null = null;

    try {
      setErrorMessage('');

      if (reservaEditando) {
        await actualizarReservaRecurso(
          reservaEditando.id_reserva,
          datos
        );
      } else {
        idCreada = await crearReservaRecurso(datos);
      }

      const nuevasReservas = await obtenerReservas();
      setReservas(nuevasReservas);

      setMostrarFormulario(false);
      setReservaEditando(undefined);

      if (idCreada != null) await cobrarReserva(idCreada, medioCobro);

    } catch (error) {
      setErrorMessage(
        (error as Error).message || 'Error al procesar la reserva'
      );

      notifications.error(
        reservaEditando
          ? 'Error al actualizar la reserva'
          : 'Error al crear la reserva'
      );
    }
  };

  const handleReservaTurnoCreada = async (reserva: ReservaTurnoCreada, medioCobro: MedioCobro) => {
    const nuevasReservas = await obtenerReservas();
    setReservas(nuevasReservas);
    setMostrarFormulario(false);
    notifications.success(
      `Reserva #${reserva.id_reserva} creada: ${reserva.recurso_nombre}.` +
        (reserva.requiere_pago ? '' : ' Confirmada.')
    );
    if (reserva.requiere_pago) await cobrarReserva(reserva.id_reserva, medioCobro);
  };

  // Manejar creación de nuevo cliente
  const handleClienteCreado = (nuevoCliente: Cliente) => {
    setClientes(prevClientes => [
      ...prevClientes,
      nuevoCliente
    ]);
  };

  return (
    <div className="container mx-auto px-4 py-6">

      <div className="flex justify-between items-center mb-6">
        {!mostrarFormulario && (
          <div className="flex gap-3">
            <button
              onClick={() => {
                setTipoFormulario('recurso');
                setMostrarFormulario(true);
              }}
              className="flex items-center px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
            >
              <PlusIcon className="h-5 w-5 mr-2" />
              Crear reserva Pádel
            </button>
            <button
              onClick={() => {
                setReservaEditando(undefined);
                setTipoFormulario('turno');
                setMostrarFormulario(true);
              }}
              className="flex items-center px-4 py-2 bg-white text-blue-600 border border-blue-600 rounded-lg hover:bg-blue-50 transition-colors"
            >
              <PlusIcon className="h-5 w-5 mr-2" />
              Crear Reserva Salones
            </button>
          </div>
        )}
      </div>

      {errorMessage && (
        <div className="mb-6 p-4 bg-red-100 border-l-4 border-red-500 text-red-700">
          <p>{errorMessage}</p>
        </div>
      )}

      {mostrarFormulario && tipoFormulario === 'turno' ? (
        <ReservaTurnoForm
          clientes={clientes}
          onCreada={handleReservaTurnoCreada}
          onCancel={() => setMostrarFormulario(false)}
        />
      ) : mostrarFormulario ? (
        <ReservaForm
          reserva={reservaEditando}
          clientes={clientes}
          recursos={recursos}
          onSubmit={handleSubmitReserva}
          isSubmitting={false}
          onClienteCreado={handleClienteCreado}
          onCancel={() => {
            setReservaEditando(undefined);
            setMostrarFormulario(false);
          }}
        />
      ) : (
        <ReservasList
          onCobrarSaldo={cobrarSaldo}
          puedeCobrarSaldo={permisosReservas.puedeCobrarSaldo}
          reservas={reservas}
          onLinkPago={(id) => cobrarReserva(id, 'link')}

          onEdit={(reserva) => {
            setTipoFormulario('recurso');
            setReservaEditando(reserva);
            setMostrarFormulario(true);
          }}

          onDelete={async (id) => {
            try {
              await eliminarReservaRecurso(id);

              const nuevasReservas = await obtenerReservas();
              setReservas(nuevasReservas);

            } catch (error) {
              setErrorMessage(
                (error as Error).message ||
                'Error al eliminar la reserva'
              );

              notifications.error(
                'Error al eliminar la reserva'
              );
            }
          }}

          onCambiarEstado={async (
            id: number,
            estado: string,
            opciones?: OpcionesCancelacionReserva
          ) => {
            try {
              await cambiarEstadoReserva(id, estado, opciones);

              const nuevasReservas = await obtenerReservas();
              setReservas(nuevasReservas);

            } catch {
              setReservas(await obtenerReservas());
              setErrorMessage(
                opciones?.liberarSenada
                  ? `No se pudo liberar la reserva #${id}. Revisá en la lista si ya se pagó el saldo.`
                  : 'Error al cambiar el estado de la reserva'
              );

              notifications.error(
                'Error al cambiar el estado'
              );
            }
          }}

          puedeEliminar={permisosReservas.puedeEliminar}
          puedeCancelar={permisosReservas.puedeCancelar}
          puedeReasignar={permisosReservas.puedeReasignar}
        />
      )}

      {cobro && <CobroModal {...cobro} onClose={() => setCobro(null)} />}

    </div>
  );
}