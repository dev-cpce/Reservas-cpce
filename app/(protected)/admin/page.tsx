import { redirect } from 'next/navigation';

import AdminTabs from '@/components/admin/AdminTabs';
import { esAdmin } from '@/lib/auth/requerirAdmin';

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  if (!(await esAdmin())) {
    redirect('/dashboard');
  }

  return <AdminTabs />;
}
