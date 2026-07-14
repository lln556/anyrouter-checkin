import type { Metadata } from "next";

import { NotificationSettingsForm } from "@/components/settings/notification-settings-form";

export const metadata: Metadata = { title: "通知设置" };

export default function SettingsPage() {
  return <NotificationSettingsForm />;
}
