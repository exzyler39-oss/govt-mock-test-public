import AdminStudentAttemptClient from "@/components/admin/AdminStudentAttemptClient";
import { requireAdminPagePermission } from "@/lib/admin-page-auth";
import { notFound } from "next/navigation";

type RouteContext = {
  params: Promise<{ studentId: string; attemptId: string }>;
};

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function AdminStudentAttemptPage({
  params,
}: RouteContext) {
  await requireAdminPagePermission("students.view");
  await requireAdminPagePermission("results.view");
  await requireAdminPagePermission("answers.review");
  const { studentId, attemptId } = await params;
  if (!uuidPattern.test(studentId) || !uuidPattern.test(attemptId)) notFound();

  return (
    <AdminStudentAttemptClient
      attemptId={attemptId}
      studentId={studentId}
    />
  );
}
