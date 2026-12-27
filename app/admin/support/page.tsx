import AdminSupportClient from "@/components/admin/AdminSupportClient";
import { requireAdminPagePermission } from "@/lib/admin-page-auth";

export default async function AdminSupportPage() {
  await requireAdminPagePermission("support.manage");
  return <AdminSupportClient />;
}
