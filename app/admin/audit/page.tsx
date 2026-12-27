import AdminAuditClient from "@/components/admin/AdminAuditClient";
import { requireAdminPagePermission } from "@/lib/admin-page-auth";

export default async function AdminAuditPage() {
  await requireAdminPagePermission("audit.view");
  return <AdminAuditClient />;
}
