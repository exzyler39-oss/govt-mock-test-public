import AdminTestsManager from "@/components/admin/AdminTestsManager";
import { requireAdminPagePermission } from "@/lib/admin-page-auth";

export default async function AdminTestsPage() {
  await requireAdminPagePermission("tests.manage");
  return <AdminTestsManager />;
}
