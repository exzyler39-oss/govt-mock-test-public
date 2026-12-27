import AdminRolesClient from "@/components/admin/AdminRolesClient";
import { requireAdminPagePermission } from "@/lib/admin-page-auth";

export default async function AdminRolesPage() {
  await requireAdminPagePermission("admins.manage");
  return <AdminRolesClient />;
}
