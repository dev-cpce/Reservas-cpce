'use client';

import React, { useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import Image from 'next/image';
import Link from 'next/link';
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import { ChevronDownIcon } from '@heroicons/react/24/outline';
import { useSupabaseClient, useUser } from '@supabase/auth-helpers-react';

import NotificacionModoHumano from './NotificacionModoHumano';

interface NavbarProps {
  title?: string;
}

export default function Navbar({ title }: NavbarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const supabase = useSupabaseClient();

  const user = useUser();
  const [isLoading, setIsLoading] = useState(false);
  
  // Función para cerrar sesión
  const handleSignOut = async () => {
    setIsLoading(true);
    try {
      await supabase.auth.signOut();
      router.push('/login');
      router.refresh();
    } catch {

    } finally {
      setIsLoading(false);
    }
  };

  // Determinar el título basado en la ruta actual si no se proporciona uno
  const getTitle = () => {
    if (title) return title;
    
    if (pathname.includes('/dashboard')) return 'Panel del Control';
    if (pathname.includes('/recursos')) return 'Gestión de Recursos';
    if (pathname.includes('/bloqueos')) return 'Gestión de Bloqueos';
    if (pathname.includes('/reservas')) return 'Gestión de Reservas';
    if (pathname.includes('/clientes')) return 'Gestión de Clientes';
    if (pathname.includes('/pagos')) return 'Gestión de Pagos';
    if (pathname.includes('/descuentos')) return 'Gestión de Descuentos';
    if (pathname.includes('/vouchers')) return 'Gestión de Vouchers';
    if (pathname.includes('/mensajes')) return 'Bandeja de WhatsApp';
    if (pathname.includes('/reportes')) return 'Reportes';
    if (pathname.includes('/cuenta')) return 'Mi cuenta';
    
    return 'ReservaYA';
  };

  return (
    <div className="h-16 px-8 border-b border-gray-200 flex items-center justify-between bg-white">
      <h1 className="text-2xl font-bold text-gray-900">{getTitle()}</h1>
      
      <div className="flex items-center gap-4">
        <NotificacionModoHumano />

        {user && (
          <Menu>
            <MenuButton className="flex items-center gap-3 rounded-lg px-2 py-1 hover:bg-gray-50 focus:outline-none data-[focus]:ring-2 data-[focus]:ring-blue-500">
              <span className="h-9 w-9 rounded-full bg-gray-200 flex items-center justify-center overflow-hidden">
                <Image
                  src="/user-avatar.svg"
                  alt=""
                  width={36}
                  height={36}
                  className="h-full w-full object-cover text-gray-500"
                />
              </span>
              <span className="text-sm font-medium text-gray-900">{user.email}</span>
              <ChevronDownIcon className="h-4 w-4 text-gray-400" />
            </MenuButton>
            <MenuItems
              anchor="bottom end"
              className="z-50 mt-2 w-52 rounded-lg border border-gray-200 bg-white py-1 shadow-lg focus:outline-none"
            >
              <MenuItem>
                <Link href="/cuenta" className="block px-4 py-2 text-sm text-gray-700 data-[focus]:bg-gray-50">
                  Cambiar contraseña
                </Link>
              </MenuItem>
              <MenuItem disabled={isLoading}>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="block w-full px-4 py-2 text-left text-sm text-red-600 data-[focus]:bg-gray-50"
                >
                  {isLoading ? 'Cerrando sesión...' : 'Cerrar sesión'}
                </button>
              </MenuItem>
            </MenuItems>
          </Menu>
        )}
      </div>
    </div>
  );
}