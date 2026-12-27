import AdminLoginForm from "@/components/admin/AdminLoginForm";
import { requireActiveStaff } from "@/lib/admin-auth";
import { redirect } from "next/navigation";

export default async function AdminLoginPage() {
  const authorization = await requireActiveStaff();

  if (authorization.authorized) {
    redirect("/admin");
  }

  return <AdminLoginForm />;
}
