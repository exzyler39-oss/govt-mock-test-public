import AdminAnswersClient from "@/components/admin/AdminAnswersClient";
import { requireAdminPagePermission } from "@/lib/admin-page-auth";

export default async function AdminAnswersPage() {
  await requireAdminPagePermission("answers.review");
  return <AdminAnswersClient />;
}
