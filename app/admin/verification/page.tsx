import AdminVerificationClient from "@/components/admin/AdminVerificationClient";
import { requireAdminPagePermission } from "@/lib/admin-page-auth";

export default async function AdminVerificationPage() {
  await requireAdminPagePermission("verification.manage");
  return <AdminVerificationClient />;
}
