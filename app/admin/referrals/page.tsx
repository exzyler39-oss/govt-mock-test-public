import { redirect } from "next/navigation";
import AdminReferralsClient from "@/components/admin/AdminReferralsClient";
import { requireAdminPermission } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminReferralsPage() {
  const auth = await requireAdminPermission("referrals.view");
  if (!auth.authorized) {
    redirect(auth.status === 401 ? "/admin/login" : "/admin");
  }

  return <AdminReferralsClient />;
}
