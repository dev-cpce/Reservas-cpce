'use client';

import { Fragment, useState } from 'react';
import { Reserva, OpcionesCancelacionReserva } from '@/types';
import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import { ReservaDetailsModal } from './ReservaDetailsModal';
import { TiempoRestante } from './TiempoRestante';
import { FiltrosReservas, FiltrosValor } from './FiltrosReservas';
import Link from 'next/link';
import { alertaSaldo } from '@/lib/cobro';
import { fechaDe, filtrarReservas, ordenarRango, rangoDePeriodo } from '@/lib/reservas-filtros';
import { 
  EyeIcon,
  PencilIcon,
  TrashIcon,
  BanknotesIcon, CheckCircleIcon,
  ChatBubbleLeftRightIcon,
  ExclamationTriangleIcon,
  LockOpenIcon,
  XCircleIcon,
  LinkIcon
} from '@heroicons/react/24/outline';

interface ReservasListProps {
  reservas: Reserva[];
  onEdit: (reserva: Reserva) => void;
  onLinkPago: (id: number) => void;
  onDelete: (id: number) => void;
  onCambiarEstado: (id: number, estado: string, opciones?: OpcionesCancelacionReserva) => void;
  puedeEliminar: boolean;
  puedeCancelar: boolean;
  puedeReasignar?: boolean;
  puedeCobrarSaldo?: boolean;
  onCobrarSaldo: (idReserva: number, saldo: number) => void;
}

export const ReservasList = ({
  reservas,
  onEdit,
  onLinkPago,
  onDelete,
  onCambiarEstado,
  puedeEliminar,
  puedeCancelar,
  puedeReasignar = false,
  puedeCobrarSaldo = false,
  onCobrarSaldo
}: ReservasListProps) => {
  const [reservaSeleccionada, setReservaSeleccionada] = useState<Reserva | null>(null);
  const [modalAbierto, setModalAbierto] = useState(false);

  const obtenerFechaHoy = () => {
    const hoy = new Date();
    return hoy.getFullYear() + '-' + 
           String(hoy.getMonth() + 1).padStart(2, '0') + '-' + 
           String(hoy.getDate()).padStart(2, '0');
  };
  
  // Al entrar se ve el día de hoy, todos los espacios y todos los estados.
  const [filtros, setFiltros] = useState<FiltrosValor>(() => {
    const hoy = obtenerFechaHoy();
    return { periodo: 'dia', fecha: hoy, desde: hoy, hasta: hoy, espacio: 'todos', estado: 'todos' };
  });

  const handleCambioEstado = (id: number, estado: string) => {
    onCambiarEstado(id, estado);
    setModalAbierto(false);
  };

  const formatearFecha = (fechaStr: string) => {
    try {
      const fecha = parseISO(fechaStr);
      return format(fecha, "dd/MM/yyyy", { locale: es });
    } catch {
      return fechaStr;
    }
  };

  const formatearHora = (horaStr: string) => {
    return horaStr.substring(0, 5);
  };

  const getEstadoClass = (estado: string) => {
    switch (estado) {
      case 'pendiente': return 'bg-yellow-100 text-yellow-800';
      case 'confirmada': return 'bg-blue-100 text-blue-800';
      case 'señada': return 'bg-orange-100 text-orange-800';
      case 'completada': return 'bg-green-100 text-green-800';
      case 'cancelada': return 'bg-red-100 text-red-800';
      default: return 'bg-gray-100 text-gray-800';
    }
  };

  const rango = filtros.periodo === 'rango'
    ? ordenarRango({ desde: filtros.desde, hasta: filtros.hasta })
    : rangoDePeriodo(filtros.periodo, filtros.fecha);
  // Señadas que administración tiene que revisar, de cualquier fecha (no solo la filtrada).
  const [soloAlertas, setSoloAlertas] = useState(false);
  const conAlerta = reservas
    .filter((r) => alertaSaldo(r))
    .sort((a, b) => `${a.fecha_reserva} ${a.hora_inicio}`.localeCompare(`${b.fecha_reserva} ${b.hora_inicio}`));
  const viendoAlertas = soloAlertas && conAlerta.length > 0;
  const reservasFiltradas = viendoAlertas
    ? conAlerta
    : filtrarReservas(reservas, { rango, espacio: filtros.espacio, estado: filtros.estado });
  const variosDias = viendoAlertas || rango.desde !== rango.hasta;

  const liberar = (reserva: Reserva) => {
    const cliente = reserva.cliente ? `${reserva.cliente.nombre} ${reserva.cliente.apellido}` : 'el cliente';
    if (!window.confirm(
      `¿Liberar el turno de la reserva #${reserva.id_reserva} de ${cliente}?\n\n` +
      'Queda cancelada y el turno vuelve a estar disponible. La seña no se reembolsa. ' +
      'El cliente no recibe un aviso automático.'
    )) return;
    onCambiarEstado(reserva.id_reserva, 'cancelada', { liberarSenada: true, motivo: 'saldo_impago' });
  };

  const formatearDia = (fechaStr: string) => {
    const texto = format(parseISO(fechaStr), "EEEE dd/MM", { locale: es });
    return texto.charAt(0).toUpperCase() + texto.slice(1);
  };

  return (
    <div className="bg-white shadow rounded-lg">
      <FiltrosReservas
        valor={filtros}
        onChange={setFiltros}
        hoy={obtenerFechaHoy()}
        rango={rango}
      />
      
      {conAlerta.length > 0 && (
        <div role="alert" className="mx-4 mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900">
          <ExclamationTriangleIcon className="h-6 w-6 shrink-0" />
          <div className="flex-1 text-sm">
            <p className="font-semibold">
              {conAlerta.length === 1
                ? '1 reserva señada sin abonar el saldo'
                : `${conAlerta.length} reservas señadas sin abonar el saldo`}
            </p>
            <p>Contactá al cliente y decidí qué hacer.</p>
          </div>
          <button
            type="button"
            aria-pressed={viendoAlertas}
            onClick={() => setSoloAlertas(!viendoAlertas)}
            className="rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-sm font-medium hover:bg-amber-100"
          >
            {viendoAlertas ? 'Volver a la lista' : 'Ver solo estas'}
          </button>
        </div>
      )}

      {/* Tabla de reservas */}
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200">
          <thead className="bg-gray-50">
            <tr>
              <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Nro. Reserva</th>
              <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Fecha</th>
              <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Horario</th>
              <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Cliente</th>
              <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Recurso</th>
              <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Costo</th>
              <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Estado</th>
              <th scope="col" className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Acciones</th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-200">
            {reservasFiltradas.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-6 py-4 text-center text-gray-500">
                  {variosDias
                    ? `No hay reservas entre el ${formatearFecha(rango.desde)} y el ${formatearFecha(rango.hasta)}`
                    : rango.desde === obtenerFechaHoy()
                      ? 'No hay reservas para hoy'
                      : `No hay reservas para el ${formatearFecha(rango.desde)}`}
                </td>
              </tr>
            ) : (
              reservasFiltradas.map((reserva, indice) => {
                const alerta = alertaSaldo(reserva);
                return (
                <Fragment key={reserva.id_reserva}>
                {/* Separador por día cuando el período abarca más de uno */}
                {variosDias && (indice === 0 || fechaDe(reservasFiltradas[indice - 1]) !== fechaDe(reserva)) && (
                  <tr className="bg-blue-50">
                    <th colSpan={8} scope="colgroup" className="px-6 py-2 text-left text-sm font-semibold text-blue-800">
                      {formatearDia(fechaDe(reserva))}
                    </th>
                  </tr>
                )}
                <tr className={alerta ? 'bg-amber-50 hover:bg-amber-100' : 'hover:bg-gray-50'}>
                  <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">
                    #{reserva.id_reserva}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                    {formatearFecha(reserva.fecha_reserva)}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                    {formatearHora(reserva.hora_inicio)} - {formatearHora(reserva.hora_fin)}
                    {reserva.id_turno != null && (
                      <span className="block text-xs text-gray-500">
                        {reserva.turno?.nombre ?? 'Turno'}
                        {reserva.fin_local && reserva.fecha_reserva && reserva.fin_local.slice(0, 10) !== reserva.fecha_reserva
                          ? ' · termina al día siguiente'
                          : ''}
                      </span>
                    )}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                    {reserva.cliente ? `${reserva.cliente.nombre} ${reserva.cliente.apellido}` : '-'}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                    {reserva.recurso?.nombre || '-'}
                    {(reserva.adicionales?.length ?? 0) > 0 && (
                      <span className="block text-xs text-gray-500">
                        {reserva.adicionales!.map(a => `${a.nombre} x${a.cantidad}`).join(', ')}
                      </span>
                    )}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                    ${(reserva.costo_reserva || reserva.costo_total || 0).toFixed(2)}
                    {reserva.precio_total != null && Number(reserva.precio_total) > Number(reserva.costo_reserva) && (
                      <span className="block text-xs text-gray-500">
                        Seña · total ${Number(reserva.precio_total).toFixed(2)}
                        {reserva.senada && (
                          <span className="block text-orange-700">
                            Saldo ${Number(reserva.saldo_pendiente).toFixed(2)}
                          </span>
                        )}
                      </span>
                    )}
                    {reserva.id_voucher != null ? (
                      <span className="ml-2 px-2 inline-flex text-xs leading-5 font-semibold rounded-full bg-purple-100 text-purple-800">
                        Voucher
                      </span>
                    ) : Number(reserva.monto_descuento) > 0 ? (
                      <span className="block text-xs text-green-700">
                        Desc. -${Number(reserva.monto_descuento).toFixed(2)}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="flex flex-col items-start space-y-2">
                      <span className={`px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${getEstadoClass(reserva.senada ? 'señada' : reserva.estado_reserva)}`}>
                        {reserva.senada ? 'Señada' : reserva.estado_reserva.charAt(0).toUpperCase() + reserva.estado_reserva.slice(1)}
                      </span>
                      {alerta && (
                        <span className="text-xs text-amber-800">
                          {alerta.recordada ? 'Recordatorio enviado, sin pago' : 'Sin recordatorio enviado'}
                          <span className="block font-semibold">
                            {alerta.horas < 0 ? 'La fecha ya pasó' : alerta.horas < 1 ? 'Empieza en menos de 1 h' : `Faltan ${alerta.horas} h`}
                          </span>
                        </span>
                      )}
                      <TiempoRestante 
                        idReserva={reserva.id_reserva}
                        estadoReserva={reserva.estado_reserva}
                        onVencimiento={() => {

                        }}
                      />
                    </div>
                  </td>
<td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
  <div className="flex justify-end space-x-2">

    {/* Ver detalle - siempre disponible */}
    <button
      onClick={() => {
        setReservaSeleccionada(reserva);
        setModalAbierto(true);
      }}
      className="text-gray-600 hover:text-gray-900"
      title="Ver detalles"
    >
      <EyeIcon className="h-5 w-5" />
    </button>

    {/* Link de pago - pendientes que todavía están dentro del plazo */}
    {reserva.estado_reserva === 'pendiente' &&
      Number(reserva.costo_reserva) > 0 &&
      reserva.fecha_expiracion_pago != null &&
      new Date(reserva.fecha_expiracion_pago).getTime() > Date.now() && (
        <button
          onClick={() => onLinkPago(reserva.id_reserva)}
          className="text-green-600 hover:text-green-900"
          title="Link de pago"
        >
          <LinkIcon className="h-5 w-5" />
        </button>
      )}

    {/* Link de pago del saldo */}
    {reserva.senada && (
      <button
        onClick={() => onLinkPago(reserva.id_reserva)}
        className="text-green-600 hover:text-green-900"
        title="Link de pago del saldo"
      >
        <LinkIcon className="h-5 w-5" />
      </button>
    )}

    {/* Cobrar en efectivo el saldo de una señada */}
    {reserva.senada && puedeCobrarSaldo && (
      <button
        onClick={() => onCobrarSaldo(reserva.id_reserva, Number(reserva.saldo_pendiente))}
        className="text-orange-600 hover:text-orange-900"
        title="Cobrar saldo en efectivo"
      >
        <BanknotesIcon className="h-5 w-5" />
      </button>
    )}

    {/* Señada impaga: abrir el chat o liberar el turno */}
    {alerta && (
      <Link
        href={`/mensajes?cliente=${reserva.id_cliente}`}
        className="text-gray-600 hover:text-gray-900"
        title="Abrir chat del cliente"
      >
        <ChatBubbleLeftRightIcon className="h-5 w-5" />
      </Link>
    )}
    {alerta && puedeCancelar && (
      <button
        onClick={() => liberar(reserva)}
        className="text-red-600 hover:text-red-900"
        title="Liberar turno (no abonó el saldo)"
      >
        <LockOpenIcon className="h-5 w-5" />
      </button>
    )}

    {/* Editar - pendientes; confirmadas/canceladas con pago (o gratis: voucher/100%) solo ADMIN/GERENCIA.
        Las reservas por turno (salones/quinchos) no se editan: se cancelan y se crean de nuevo. */}
    {reserva.id_turno == null &&
      (reserva.estado_reserva === 'pendiente' ||
      (puedeReasignar &&
        (reserva.tiene_pago_aprobado ||
          reserva.id_voucher != null ||
          Number(reserva.costo_reserva) === 0) &&
        (reserva.estado_reserva === 'confirmada' ||
          reserva.estado_reserva === 'cancelada'))) && (
      <button
        onClick={() => onEdit(reserva)}
        className="text-blue-600 hover:text-blue-900"
        title="Editar reserva"
      >
        <PencilIcon className="h-5 w-5" />
      </button>
    )}

    {/* Aprobar reserva cancelada con pago previo (pago tardío) */}
    {puedeReasignar &&
      reserva.estado_reserva === 'cancelada' &&
      reserva.tiene_pago_aprobado && (
        <button
          onClick={() => {
            if (window.confirm('¿Aprobar esta reserva cancelada con pago previo?')) {
              onCambiarEstado(reserva.id_reserva, 'confirmada');
            }
          }}
          className="text-green-600 hover:text-green-900"
          title="Aprobar reserva (pago tardío)"
        >
          <CheckCircleIcon className="h-5 w-5" />
        </button>
      )}

    {/* Cancelar - solo GERENCIA/ADMIN y reservas pendientes */}
    {reserva.estado_reserva === 'pendiente' &&
      puedeCancelar && (
        <button
          onClick={() =>
            onCambiarEstado(reserva.id_reserva, 'cancelada')
          }
          className="text-red-600 hover:text-red-900"
          title="Cancelar reserva"
        >
          <XCircleIcon className="h-5 w-5" />
        </button>
      )}

    {/* Cancelar reserva con voucher (confirmada) - ADMIN/GERENCIA: elige si devuelve el cupo */}
    {reserva.estado_reserva === 'confirmada' &&
      reserva.id_voucher != null &&
      puedeReasignar && (
        <button
          onClick={() => {
            if (!window.confirm('¿Cancelar esta reserva con voucher?')) return;
            const devolverCupo = window.confirm(
              'Aceptar: se devuelve el cupo al cliente.\nCancelar: el turno cuenta como usado y el cupo NO se devuelve.'
            );
            onCambiarEstado(reserva.id_reserva, 'cancelada', {
              consumirCupoVoucher: !devolverCupo
            });
          }}
          className="text-red-600 hover:text-red-900"
          title="Cancelar reserva con voucher"
        >
          <XCircleIcon className="h-5 w-5" />
        </button>
      )}

    {/* Eliminar - GERENCIA/ADMIN:
        pendiente o cancelada */}
    {(reserva.estado_reserva === 'pendiente' ||
      reserva.estado_reserva === 'cancelada') &&
      puedeEliminar && (
        <button
          onClick={() => onDelete(reserva.id_reserva)}
          className="text-red-600 hover:text-red-900"
          title="Eliminar reserva"
        >
          <TrashIcon className="h-5 w-5" />
        </button>
      )}

  </div>
</td>
                </tr>
                </Fragment>
              );
              })
            )}
          </tbody>
        </table>
      </div>
      
      {/* Modal de detalles */}
      {reservaSeleccionada && (
        <ReservaDetailsModal
          reserva={reservaSeleccionada}
          isOpen={modalAbierto}
          onClose={() => setModalAbierto(false)}
        />
      )}
    </div>
  );
};

export default ReservasList;