import AdminStudentsClient from "@/components/admin/AdminStudentsClient";
import { requireAdminPermission } from "@/lib/admin-auth";
import { requireAdminPagePermission } from "@/lib/admin-page-auth";

export default async function AdminStudentsPage() {
  await requireAdminPagePermission("students.view");
  const manageAuthorization = await requireAdminPermission("students.manage");
  if (!manageAuthorization.authorized && manageAuthorization.status === 500) {
    throw new Error("Unable to verify student-management permissions.");
  }

  return (
    <AdminStudentsClient
      canManageStudents={manageAuthorization.authorized}
    />
  );
}
