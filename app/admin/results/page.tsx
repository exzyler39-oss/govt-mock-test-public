import { AdminResourcePage } from "@/components/admin/AdminResourcePage";
import { requireAdminPagePermission } from "@/lib/admin-page-auth";

export default async function AdminResultsPage() {
  await requireAdminPagePermission("results.view");
  return <AdminResourcePage resource="results" eyebrow="Performance intelligence" title="Results & analytics" description="Review recent test attempts with score, accuracy, time taken, student and paper details. Summary metrics are calculated from the latest 300 attempts." columns={[{key:"created_at",label:"Attempted",format:"date"},{key:"student_name",label:"Student"},{key:"test_title",label:"Test",wide:true},{key:"score",label:"Score"},{key:"accuracy",label:"Accuracy"},{key:"correct_count",label:"Correct"},{key:"wrong_count",label:"Wrong"},{key:"time_taken_seconds",label:"Time (sec)"},{key:"status",label:"Status"}]} />;
}