'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import clsx from 'clsx';
import {
    HomeIcon,
    TableCellsIcon,
    CalendarDaysIcon,
    UserGroupIcon,
    CreditCardIcon,
    NoSymbolIcon,
    ChartBarIcon,
    ArrowRightOnRectangleIcon,
    ShieldCheckIcon,
    ChatBubbleLeftRightIcon,
    ReceiptPercentIcon,
    TicketIcon,
    ClockIcon,
    ChevronDownIcon
} from '@heroicons/react/24/outline';
import { obtenerPermisosReportes } from '@/app/api/reportes/permissions';
import { obtenerEsAdminMonitoreo } from '@/app/api/admin/monitoreo/actions';
import { obtenerPermisosMensajes } from '@/app/api/mensajes/actions';
import { obtenerPermisosDescuentos } from '@/app/api/descuentos/actions';
import { obtenerPermisosVouchers } from '@/app/api/vouchers/actions';
import { obtenerPermisosCatalogo } from '@/app/api/turnos/actions';

type NavItem = { name: string; href: string; icon: typeof HomeIcon };
type NavSection = {
    titulo: string;
    items: NavItem[];
    desplegable?: boolean;
};

const inicio: NavItem = { name: 'Inicio', href: '/dashboard', icon: HomeIcon };

const secciones: NavSection[] = [
    {
        titulo: 'Gestión',
        items: [
            { name: 'Reservas', href: '/reservas', icon: CalendarDaysIcon },
            { name: 'Clientes', href: '/clientes', icon: UserGroupIcon },
            { name: 'Pagos', href: '/pagos', icon: CreditCardIcon },
            { name: 'Mensajes', href: '/mensajes', icon: ChatBubbleLeftRightIcon }
        ]
    },
    {
        titulo: 'Análisis y control',
        items: [
            { name: 'Reportes', href: '/reportes', icon: ChartBarIcon },
            { name: 'Monitoreo', href: '/admin', icon: ShieldCheckIcon }
        ]
    },
    {
        titulo: 'Configuración',
        desplegable: true,
        items: [
            { name: 'Recursos', href: '/recursos', icon: TableCellsIcon },
            { name: 'Bloqueos', href: '/bloqueos', icon: NoSymbolIcon },
            { name: 'Turnos y tarifas', href: '/turnos', icon: ClockIcon },
            { name: 'Descuentos', href: '/descuentos', icon: ReceiptPercentIcon },
            { name: 'Vouchers', href: '/vouchers', icon: TicketIcon }
        ]
    }
];

export default function Sidebar() {
    const pathname = usePathname();

    const [puedeVerReportes, setPuedeVerReportes] = useState(false);

    const [puedeVerAdmin, setPuedeVerAdmin] = useState(false);

    const [puedeVerMensajes, setPuedeVerMensajes] = useState(false);

    const [puedeVerDescuentos, setPuedeVerDescuentos] = useState(false);

    const [puedeVerVouchers, setPuedeVerVouchers] = useState(false);

    const [puedeVerCatalogo, setPuedeVerCatalogo] = useState(false);

    useEffect(() => {
        let activo = true;

        const cargarPermisos = async () => {
            try {
                const permisosDescuentos = await obtenerPermisosDescuentos();

                if (activo) {
                    setPuedeVerDescuentos(permisosDescuentos.puedeVer);
                }
            } catch {
                if (activo) {
                    setPuedeVerDescuentos(false);
                }
            }

            try {
                const permisosCatalogo = await obtenerPermisosCatalogo();

                if (activo) {
                    setPuedeVerCatalogo(permisosCatalogo.puedeVer);
                }
            } catch {
                if (activo) {
                    setPuedeVerCatalogo(false);
                }
            }

            try {
                const permisosVouchers = await obtenerPermisosVouchers();

                if (activo) {
                    setPuedeVerVouchers(permisosVouchers.puedeVer);
                }
            } catch {
                if (activo) {
                    setPuedeVerVouchers(false);
                }
            }
            try {
                const permisos = await obtenerPermisosReportes();

                if (activo) {
                    setPuedeVerReportes(permisos.puedeVer);
                }
            } catch {
                if (activo) {
                    setPuedeVerReportes(false);
                }
            }

            try {
                const admin = await obtenerEsAdminMonitoreo();

                if (activo) {
                    setPuedeVerAdmin(admin);
                }
            } catch {
                if (activo) {
                    setPuedeVerAdmin(false);
                }
            }

            try {
                const permisosMensajes = await obtenerPermisosMensajes();

                if (activo) {
                    setPuedeVerMensajes(permisosMensajes.puedeVer);
                }
            } catch {
                if (activo) {
                    setPuedeVerMensajes(false);
                }
            }
        };

        cargarPermisos();

        return () => {
            activo = false;
        };
    }, []);

    const itemVisible = (item: NavItem) => {
        if (item.href === '/reportes') {
            return puedeVerReportes;
        }

        if (item.href === '/admin') {
            return puedeVerAdmin;
        }

        if (item.href === '/mensajes') {
            return puedeVerMensajes;
        }

        if (item.href === '/descuentos') {
            return puedeVerDescuentos;
        }

        if (item.href === '/vouchers') {
            return puedeVerVouchers;
        }

        if (item.href === '/turnos') {
            return puedeVerCatalogo;
        }

        return true;
    };

    const seccionesVisibles = secciones
        .map((s) => ({ ...s, items: s.items.filter(itemVisible) }))
        .filter((s) => s.items.length > 0);

    const [configAbierta, setConfigAbierta] = useState(false);

    const enConfiguracion = secciones
        .find((s) => s.desplegable)
        ?.items.some((i) => pathname === i.href || pathname.startsWith(i.href + '/'));

    // Si se navega a una página de configuración, el desplegable se muestra abierto.
    const configVisible = configAbierta || !!enConfiguracion;

    const renderItem = (item: NavItem) => {
        const Icon = item.icon;
        const isActive = pathname === item.href || pathname.startsWith(item.href + '/');

        return (
            <Link
                key={item.name}
                href={item.href}
                className={clsx(
                    'flex items-center gap-x-3 px-4 py-2.5 text-sm font-medium rounded-lg transition-colors duration-200',
                    isActive
                        ? 'bg-blue-50 text-blue-600'
                        : 'text-gray-700 hover:bg-gray-50 hover:text-blue-600'
                )}
            >
                <Icon className="w-5 h-5" />
                {item.name}
            </Link>
        );
    };

    return (
        <div className="flex flex-col h-full bg-white border-r border-gray-200 w-64 py-4 shadow-md">
            <div className="px-6 mb-8 flex items-center">
                <div className="bg-blue-600 text-white p-2 rounded mr-2">
                    <svg
                        xmlns="http://www.w3.org/2000/svg"
                        className="h-5 w-5"
                        viewBox="0 0 20 20"
                        fill="currentColor"
                    >
                        <path d="M10.707 2.293a1 1 0 00-1.414 0l-7 7a1 1 0 001.414 1.414L4 10.414V17a1 1 0 001 1h2a1 1 0 001-1v-2a1 1 0 011-1h2a1 1 0 001 1v2a1 1 0 001 1h2a1 1 0 001-1v-6.586l.293.293a1 1 0 001.414-1.414l-7-7z" />
                    </svg>
                </div>

                <h2 className="text-xl font-semibold text-gray-900">
                    ReservaYA
                </h2>
            </div>

            <nav className="flex-1 px-3 space-y-1 overflow-y-auto">
                {renderItem(inicio)}

                {seccionesVisibles.map((seccion) => (
                    <div key={seccion.titulo} className="pt-4">
                        {seccion.desplegable ? (
                            <button
                                type="button"
                                onClick={() => setConfigAbierta((v) => !v)}
                                aria-expanded={configVisible}
                                className="w-full flex items-center justify-between px-4 mb-1 text-xs font-semibold uppercase tracking-wider text-gray-400 hover:text-gray-600 transition-colors"
                            >
                                {seccion.titulo}
                                <ChevronDownIcon
                                    className={clsx(
                                        'w-4 h-4 transition-transform duration-200',
                                        configVisible && 'rotate-180'
                                    )}
                                />
                            </button>
                        ) : (
                            <p className="px-4 mb-1 text-xs font-semibold uppercase tracking-wider text-gray-400">
                                {seccion.titulo}
                            </p>
                        )}

                        {(!seccion.desplegable || configVisible) && (
                            <div className="space-y-1">
                                {seccion.items.map(renderItem)}
                            </div>
                        )}
                    </div>
                ))}
            </nav>

            <div className="px-3 mt-auto pt-4 border-t border-gray-200">
                <Link
                    href="/login"
                    className="flex items-center gap-x-3 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 hover:text-red-600 rounded-lg transition-colors duration-200"
                >
                    <ArrowRightOnRectangleIcon className="w-5 h-5" />
                    Cerrar sesión
                </Link>
            </div>
        </div>
    );
}