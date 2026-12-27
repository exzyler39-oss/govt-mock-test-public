import AdminStudentDetailClient from "@/components/admin/AdminStudentDetailClient";
import { requireAdminPagePermission } from "@/lib/admin-page-auth";
import { requireAdminPermission } from "@/lib/admin-auth";
import { notFound } from "next/navigation";

type RouteContext = {
  params: Promise<{ studentId: string }>;
};

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function AdminStudentDetailPage({
  params,
}: RouteContext) {
  await requireAdminPagePermission("students.view");
  await requireAdminPagePermission("results.view");
  await requireAdminPagePermission("answers.review");
  const { studentId } = await params;
  if (!uuidPattern.test(studentId)) notFound();

  const manageAuthorization = await requireAdminPermission("students.manage");
  if (!manageAuthorization.authorized && manageAuthorization.status === 500) {
    throw new Error("Unable to verify student-management permissions.");
  }

  return (
    <AdminStudentDetailClient
      canManageStudents={manageAuthorization.authorized}
      studentId={studentId}
    />
  );
}
