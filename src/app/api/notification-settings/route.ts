import { notificationSettingsHandlers } from "@/lib/notification-handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = notificationSettingsHandlers.GET;
export const PUT = notificationSettingsHandlers.PUT;
export const DELETE = notificationSettingsHandlers.DELETE;
