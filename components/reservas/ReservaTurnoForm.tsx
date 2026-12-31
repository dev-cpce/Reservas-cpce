'use client';

import { useEffect, useMemo, useState } from 'react';
import CampoBusqueda from '@/components/ui/CampoBusqueda';
import type { Cliente } from '@/types';
import type {
  AdicionalSolicitado,
  CategoriaTurno,
  DisponibilidadTurnos,
  PrecioTurno,
  ReservaTurnoCreada,
} from '@/types/turnos';
import {
  calcularPrecioTurno,
  crearReservaTurno,
  obtenerCategoriasTurno,
  obtenerDisponibilidadTurnos,
} from '@/app/api/reservas/actions';
import { buscarClientes } from '@/app/api/clientes/actions';
import { correspondeCobrarTotal } from '@/lib/cobro';

import FormaCobro, { type MedioCobro } from './FormaCobro';

interface Props {
  clientes: Cliente[];
  onCreada: (reserva: ReservaTurnoCreada, medioCobro: MedioCobro) => Promise<void> | void;
  onCancel: () => void;
}

const dinero = (n: number) =>
  new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(n);

const MOTIVOS: Record<string, string> = {
  RESERVA_DIARIA: 'ya reservado ese día',
  SOLAPAMIENTO: 'se superpone con otra reserva',
  BLOQUEO: 'bloqueado por administración',
  TURNO_PASADO: 'turno ya comenzado',
  SIN_UNIDADES: 'sin unidades disponibles',
};

function hoyArgentina() {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export default function ReservaTurnoForm({ clientes, onCreada, onCancel }: Props) {
  const [categorias, setCategorias] = useState<CategoriaTurno[]>([]);
  const [categoria, setCategoria] = useState('');
  const [fecha, setFecha] = useState(hoyArgentina());
  const [busqueda, setBusqueda] = useState('');
  const [resultados, setResultados] = useState<Cliente[]>(clientes.slice(0, 10));
  const [cliente, setCliente] = useState<Cliente | null>(null);
  const [disponibilidad, setDisponibilidad] = useState<DisponibilidadTurnos | null>(null);
  const [idTurno, setIdTurno] = useState<number | null>(null);
  const [cantidades, setCantidades] = useState<Record<string, number>>({});
  const [precio, setPrecio] = useState<PrecioTurno | null>(null);
  const [errorDisponibilidad, setErrorDisponibilidad] = useState('');
  const [errorPrecio, setErrorPrecio] = useState('');
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [medioCobro, setMedioCobro] = useState<MedioCobro>('link');

  useEffect(() => {
    obtenerCategoriasTurno()
      .then((lista) => {
        setCategorias(lista);
        if (lista.length > 0) setCategoria((actual) => actual || lista[0].codigo);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'No se pudieron cargar las categorías.'));
  }, []);

  // Búsqueda de clientes (misma función que usa el formulario de Pádel).
  useEffect(() => {
    const termino = busqueda.trim();
    if (!termino) {
      setResultados(clientes.slice(0, 10));
      return;
    }
    const t = setTimeout(async () => {
      try {
        setResultados(await buscarClientes(termino));
      } catch {
        setResultados([]);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [busqueda, clientes]);

  const adicionalesSolicitados: AdicionalSolicitado[] = useMemo(
    () =>
      Object.entries(cantidades)
        .filter(([, cantidad]) => cantidad > 0)
        .map(([codigo, cantidad]) => ({ codigo, cantidad })),
    [cantidades]
  );

  // Un cliente NO SOCIO no puede reservar categorías exclusivas de socios.
  const categoriaBloqueada = (c?: CategoriaTurno) =>
    !!c && !!cliente && cliente.tipo_cliente !== 'SOCIO' && c.acceso === 'SOLO_SOCIOS';

  // Al elegir un cliente no socio, si la categoría marcada es solo para socios se pasa a la primera permitida.
  useEffect(() => {
    const actual = categorias.find((c) => c.codigo === categoria);
    if (!categoriaBloqueada(actual)) return;
    const permitida = categorias.find((c) => !categoriaBloqueada(c));
    if (permitida) setCategoria(permitida.codigo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cliente, categorias, categoria]);

  // Disponibilidad por turno (solo lectura). Depende de categoría, fecha y cliente.
  useEffect(() => {
    setIdTurno(null);
    setCantidades({});
    setPrecio(null);
    setDisponibilidad(null);
    setErrorDisponibilidad('');

    if (!categoria || !fecha) return;
    if (categoriaBloqueada(categorias.find((c) => c.codigo === categoria))) return;

    let vigente = true;
    setCargando(true);
    obtenerDisponibilidadTurnos(categoria, fecha, cliente?.id_cliente ?? null)
      .then((r) => {
        if (!vigente) return;
        if (r.ok) setDisponibilidad(r.data);
        else setErrorDisponibilidad(r.message);
      })
      .catch((e) => vigente && setErrorDisponibilidad(e instanceof Error ? e.message : 'No se pudo consultar.'))
      .finally(() => vigente && setCargando(false));

    return () => {
      vigente = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoria, fecha, cliente, categorias]);

  // Importe exacto calculado por la base (tarifa + adicionales).
  useEffect(() => {
    setPrecio(null);
    setErrorPrecio('');
    if (!cliente || !categoria || !fecha || idTurno === null) return;

    let vigente = true;
    calcularPrecioTurno(cliente.id_cliente, categoria, fecha, adicionalesSolicitados)
      .then((r) => {
        if (!vigente) return;
        // Con menos de 72 h se cobra el total en lugar de la seña (igual que al crear).
        const inicio = disponibilidad?.turnos.find((t) => t.id_turno === idTurno)?.hora_inicio;
        if (r.ok && r.data.es_sena && inicio && correspondeCobrarTotal(fecha, inicio)) {
          setPrecio({ ...r.data, es_sena: false, monto_a_pagar: r.data.costo_final, saldo: 0 });
        } else if (r.ok) setPrecio(r.data);
        else setErrorPrecio(r.message);
      })
      .catch((e) => vigente && setErrorPrecio(e instanceof Error ? e.message : 'No se pudo calcular el precio.'));

    return () => {
      vigente = false;
    };
  }, [cliente, categoria, fecha, idTurno, adicionalesSolicitados, disponibilidad]);

  const categoriaActual = categorias.find((c) => c.codigo === categoria);

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!cliente) return setError('Seleccioná un cliente.');
    if (categoriaBloqueada(categoriaActual)) {
      return setError('Este recurso es exclusivo para socios y el cliente seleccionado no es socio.');
    }
    if (idTurno === null) return setError('Seleccioná un turno.');

    setGuardando(true);
    try {
      const resultado = await crearReservaTurno({
        id_cliente: cliente.id_cliente,
        categoria,
        fecha_reserva: fecha,
        id_turno: idTurno,
        adicionales: adicionalesSolicitados,
      });
      if (!resultado.ok) {
        setError(resultado.message);
        return;
      }
      await onCreada(resultado.data, medioCobro);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear la reserva.');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="bg-white p-6 rounded-lg shadow">
      <h2 className="text-xl font-semibold mb-1">Nueva reserva de salón o quincho</h2>
      <p className="text-sm text-gray-500 mb-4">
        El importe y la unidad los define el sistema. Para quinchos se asigna automáticamente uno libre.
      </p>

      {error && <div className="mb-4 p-4 bg-red-100 border-l-4 border-red-500 text-red-700">{error}</div>}

      <form onSubmit={enviar} className="space-y-6">
        <div>
          <label className="block mb-2 text-sm font-medium text-gray-700">Cliente</label>
          {cliente ? (
            <div className="flex items-center justify-between p-3 bg-gray-50 border border-gray-200 rounded">
              <span className="text-sm">
                {cliente.apellido}, {cliente.nombre}{' '}
                <span
                  className={`ml-2 px-2 py-0.5 rounded-full text-xs ${
                    cliente.tipo_cliente === 'SOCIO' ? 'bg-green-100 text-green-800' : 'bg-gray-200 text-gray-700'
                  }`}
                >
                  {cliente.tipo_cliente === 'SOCIO' ? 'Socio' : 'No socio'}
                </span>
              </span>
              <button type="button" className="text-sm text-blue-600 hover:text-blue-700" onClick={() => setCliente(null)}>
                Cambiar
              </button>
            </div>
          ) : (
            <div>
              <CampoBusqueda
                value={busqueda}
                onChange={setBusqueda}
                placeholder="Buscar cliente por matrícula, nombre, apellido o teléfono..."
              />
              <ul className="mt-2 max-h-48 overflow-y-auto border border-gray-300 rounded-md bg-white shadow-sm divide-y">
                {resultados.map((c) => (
                  <li key={c.id_cliente}>
                    <button
                      type="button"
                      className="w-full text-left px-4 py-2 text-sm hover:bg-gray-50"
                      onClick={() => setCliente(c)}
                    >
                      {c.apellido}, {c.nombre}
                      <span className="ml-2 text-xs text-gray-500">
                        {c.tipo_cliente === 'SOCIO' ? 'Socio' : 'No socio'}
                        {c.telefono ? ` · ${c.telefono}` : ''}
                      </span>
                    </button>
                  </li>
                ))}
                {resultados.length === 0 && <li className="px-3 py-2 text-sm text-gray-500">Sin resultados</li>}
              </ul>
            </div>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-medium text-gray-700">
            Recurso
            <select
              className="mt-1 block w-full rounded-md border border-gray-300 shadow-sm px-3 py-2 text-sm focus:border-blue-500 focus:ring focus:ring-blue-500 focus:ring-opacity-50"
              value={categoria}
              onChange={(e) => setCategoria(e.target.value)}
            >
              {categorias.map((c) => (
                <option key={c.codigo} value={c.codigo} disabled={categoriaBloqueada(c)}>
                  {c.nombre}
                  {c.acceso === 'SOLO_SOCIOS' ? ' (solo socios)' : ''}
                </option>
              ))}
            </select>
            {categoriaActual && (
              <span className="block mt-1 text-xs text-gray-500">
                Capacidad {categoriaActual.capacidad} personas
                {categoriaActual.asignacion_automatica ? ' · la unidad se asigna automáticamente' : ''}
              </span>
            )}
          </label>
          <label className="text-sm font-medium text-gray-700">
            Fecha
            <input
              type="date"
              min={hoyArgentina()}
              className="mt-1 block w-full rounded-md border border-gray-300 shadow-sm px-3 py-2 text-sm focus:border-blue-500 focus:ring focus:ring-blue-500 focus:ring-opacity-50"
              value={fecha}
              onChange={(e) => setFecha(e.target.value)}
              required
            />
          </label>
        </div>

        <div>
          <p className="mb-2 text-sm font-medium text-gray-700">Turno</p>
          {cliente && cliente.tipo_cliente !== 'SOCIO' && categorias.some((c) => c.acceso === 'SOLO_SOCIOS') && (
            <p className="mb-2 text-xs text-gray-500">
              El cliente es no socio: solo puede reservar los recursos que no son exclusivos de socios.
            </p>
          )}
          {cargando && <p className="text-sm text-gray-500">Consultando disponibilidad...</p>}
          {errorDisponibilidad && <p className="text-sm text-red-600">{errorDisponibilidad}</p>}
          {disponibilidad && (
            <div className="grid gap-3 sm:grid-cols-3">
              {disponibilidad.turnos.map((t) => (
                <label
                  key={t.id_turno}
                  className={`p-3 border rounded cursor-pointer ${
                    !t.disponible
                      ? 'bg-gray-50 text-gray-400 cursor-not-allowed'
                      : idTurno === t.id_turno
                        ? 'border-blue-600 ring-2 ring-blue-200'
                        : 'border-gray-300 hover:border-blue-400'
                  }`}
                >
                  <input
                    type="radio"
                    name="turno"
                    className="mr-2"
                    disabled={!t.disponible}
                    checked={idTurno === t.id_turno}
                    onChange={() => setIdTurno(t.id_turno)}
                  />
                  <span className="font-medium">{t.nombre}</span>
                  <span className="block text-sm">
                    {t.hora_inicio} – {t.hora_fin}
                    {t.fin_dia_siguiente ? ' (día siguiente)' : ''}
                  </span>
                  <span className="block text-xs">
                    {t.disponible
                      ? categoriaActual?.asignacion_automatica
                        ? `${t.unidades_disponibles} disponible${t.unidades_disponibles === 1 ? '' : 's'}`
                        : 'Disponible'
                      : (t.motivo && MOTIVOS[t.motivo]) || 'No disponible'}
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>

        {disponibilidad && disponibilidad.adicionales.length > 0 && (
          <div>
            <p className="mb-2 text-sm font-medium text-gray-700">Adicionales</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {disponibilidad.adicionales.map((a) => (
                <label key={a.codigo} className="flex items-center justify-between gap-3 p-3 border border-gray-200 rounded text-sm">
                  <span>
                    {a.nombre}
                    <span className="block text-xs text-gray-500">
                      {dinero(a.precio)} c/u · máximo {a.cantidad_maxima}
                    </span>
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={a.cantidad_maxima}
                    className="w-20 p-1 border border-gray-300 rounded"
                    value={cantidades[a.codigo] ?? 0}
                    onChange={(e) =>
                      setCantidades({
                        ...cantidades,
                        [a.codigo]: Math.max(0, Math.min(a.cantidad_maxima, Number(e.target.value) || 0)),
                      })
                    }
                  />
                </label>
              ))}
            </div>
          </div>
        )}

        {(precio || errorPrecio) && (
          <div className="p-4 bg-blue-50 rounded-lg text-sm">
            {errorPrecio && <p className="text-red-600">{errorPrecio}</p>}
            {precio && (
              <>
                <div className="flex justify-between">
                  <span className="text-gray-600">Tarifa ({precio.tipo_cliente === 'SOCIO' ? 'socio' : 'no socio'})</span>
                  <span>{dinero(precio.costo_base)}</span>
                </div>
                {precio.adicionales.map((a) => (
                  <div key={a.codigo} className="flex justify-between">
                    <span className="text-gray-600">
                      {a.nombre} x{a.cantidad}
                    </span>
                    <span>{dinero(a.subtotal)}</span>
                  </div>
                ))}
                {precio.es_sena ? (
                  <>
                    <div className="flex justify-between mt-2 pt-2 border-t border-blue-200">
                      <span className="text-gray-600">Total del servicio</span>
                      <span>{dinero(precio.costo_final)}</span>
                    </div>
                    <div className="flex justify-between text-base font-bold text-blue-800">
                      <span>Seña a pagar ahora</span>
                      <span>{dinero(precio.monto_a_pagar)}</span>
                    </div>
                    <div className="flex justify-between text-gray-600">
                      <span>Saldo a abonar en el predio</span>
                      <span>{dinero(precio.saldo)}</span>
                    </div>
                    <p className="mt-1 text-xs text-gray-500">La seña no es reembolsable.</p>
                  </>
                ) : (
                  <div className="flex justify-between mt-2 pt-2 border-t border-blue-200 text-base font-bold text-blue-800">
                    <span>Total a pagar</span>
                    <span>{dinero(precio.monto_a_pagar)}</span>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {precio?.monto_a_pagar !== 0 && <FormaCobro valor={medioCobro} onChange={setMedioCobro} />}

        <div className="flex justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 border border-gray-300 rounded-md text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={guardando || !cliente || idTurno === null || Boolean(errorPrecio)}
            className="px-4 py-2 bg-blue-600 text-white rounded-md text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
          >
            {guardando ? 'Creando...' : 'Crear reserva'}
          </button>
        </div>
      </form>
    </div>
  );
}
