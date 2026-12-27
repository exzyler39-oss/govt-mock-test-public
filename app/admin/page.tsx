import { redirect } from "next/navigation";
import { requireAdminPermission } from "@/lib/admin-auth";
import AdminDashboard from "@/components/admin/AdminDashboard";

export default async function AdminPage() {
  const authorization = await requireAdminPermission("dashboard.view");

  if (!authorization.authorized) {
    if (authorization.status === 500) {
      throw new Error(authorization.error);
    }

    redirect("/admin/login");
  }

  return <AdminDashboard />;
}
