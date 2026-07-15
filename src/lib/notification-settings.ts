import { eq } from "drizzle-orm";

import { db } from "./db";
import { notificationSettings } from "./db/schema";
import { decrypt, encrypt } from "./encryption";
import { now } from "./utils";
import {
  detectWebhookProvider,
  maskWebhookUrl,
  type WebhookProvider,
} from "./webhook";

export interface NotificationSettingView {
  configured: boolean;
  enabled: boolean;
  provider: WebhookProvider | null;
  maskedUrl: string | null;
}

export function createNotificationSettingsRepository(database = db) {
  function get(userId: number) {
    return database
      .select()
      .from(notificationSettings)
      .where(eq(notificationSettings.userId, userId))
      .get();
  }

  function getDecrypted(userId: number): { url: string; enabled: boolean } | null {
    const settings = database
      .select({
        webhookUrl: notificationSettings.webhookUrl,
        enabled: notificationSettings.enabled,
      })
      .from(notificationSettings)
      .where(eq(notificationSettings.userId, userId))
      .get();
    if (!settings) return null;

    return {
      url: decrypt(settings.webhookUrl),
      enabled: settings.enabled,
    };
  }

  function getView(userId: number): NotificationSettingView {
    const settings = getDecrypted(userId);
    if (!settings) {
      return { configured: false, enabled: false, provider: null, maskedUrl: null };
    }

    return {
      configured: true,
      enabled: settings.enabled,
      provider: detectWebhookProvider(settings.url),
      maskedUrl: maskWebhookUrl(settings.url),
    };
  }

  function upsert(userId: number, url: string | undefined, enabled: boolean) {
    if (url === undefined) {
      const updated = database
        .update(notificationSettings)
        .set({ enabled, updatedAt: now() })
        .where(eq(notificationSettings.userId, userId))
        .returning()
        .get();

      if (updated) return updated;
      if (enabled) {
        throw new Error("Cannot enable notification settings without a webhook URL");
      }
      throw new Error("Webhook URL is required to create notification settings");
    }

    const webhookUrl = encrypt(url);

    return database
      .insert(notificationSettings)
      .values({ userId, webhookUrl, enabled, createdAt: now(), updatedAt: now() })
      .onConflictDoUpdate({
        target: notificationSettings.userId,
        set: {
          webhookUrl,
          enabled,
          updatedAt: now(),
        },
      })
      .returning()
      .get();
  }

  function remove(userId: number) {
    return database
      .delete(notificationSettings)
      .where(eq(notificationSettings.userId, userId))
      .run();
  }

  return { get, getDecrypted, getView, upsert, remove };
}
