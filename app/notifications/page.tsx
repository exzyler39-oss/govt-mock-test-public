import type { Metadata } from "next";
import NotificationsCenterClient from "@/components/notifications/NotificationsCenterClient";

export const metadata: Metadata = {
  title: "Notifications | Govt Mock Test",
  description:
    "View support replies, newly published mock tests, results, and payment updates.",
};

export default function NotificationsPage() {
  return <NotificationsCenterClient />;
}
