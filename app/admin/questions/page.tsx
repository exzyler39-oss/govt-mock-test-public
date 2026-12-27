import AdminQuestionsManager from "@/components/admin/AdminQuestionsManager";
import { requireAdminPagePermission } from "@/lib/admin-page-auth";

export default async function AdminQuestionsPage({
  searchParams,
}: {
  searchParams?: Promise<{ testId?: string; examId?: string }>;
}) {
  await requireAdminPagePermission("questions.manage");
  const resolved = (await searchParams) ?? {};
  return (
    <AdminQuestionsManager
      initialTestId={
        typeof resolved.testId === "string" && /^\d+$/.test(resolved.testId)
          ? resolved.testId
          : undefined
      }
      initialExamId={
        typeof resolved.examId === "string" && /^\d+$/.test(resolved.examId)
          ? resolved.examId
          : undefined
      }
    />
  );
}
