import { AdminResourcePage } from "@/components/admin/AdminResourcePage";
import { requireAdminPagePermission } from "@/lib/admin-page-auth";

export default async function AdminExamsPage() {
  await requireAdminPagePermission("exam.manage");
  return <AdminResourcePage resource="exams" eyebrow="Content management" title="Exam catalogue" description="Inspect the exam hierarchy, groups, subjects and topic mappings used by the live catalogue. Existing records are preserved; content writes remain gated until the catalogue editor can validate all dependent relationships." columns={[{key:"id",label:"ID"},{key:"name",label:"Exam name"},{key:"slug",label:"Slug"},{key:"exam_group_id",label:"Group ID"},{key:"parent_exam_id",label:"Parent ID"},{key:"is_active",label:"Active"},{key:"display_order",label:"Order"}]} />;
}