import { sql } from "drizzle-orm";
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  username: text("username").notNull().unique(),
  password: text("password").notNull(),
  role: text("role").notNull().default("user"),
  approvalStatus: text("approval_status").notNull().default("approved"),
  createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
});

export const accounts = sqliteTable(
  "accounts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // 展示名，便于区分多账号；鉴权依赖 session + New-Api-User
    anyrouterUsername: text("anyrouter_username").notNull(),
    sessionCookie: text("session_cookie").notNull(),
    // AnyRouter / NewAPI 请求头 New-Api-User，通常是用户数字 ID
    apiUser: text("api_user").notNull(),
    sessionRefreshedAt: text("session_refreshed_at"),
    balance: real("balance"),
    usedQuota: real("used_quota"),
    lastCheckinAt: text("last_checkin_at"),
    lastCheckinStatus: text("last_checkin_status"),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    extraData: text("extra_data"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
  },
  (table) => ({
    userIdIdx: index("idx_accounts_user_id").on(table.userId),
    userAccountUnique: uniqueIndex("idx_accounts_user_username").on(
      table.userId,
      table.anyrouterUsername,
    ),
  }),
);

export const checkinLogs = sqliteTable(
  "checkin_logs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    success: integer("success", { mode: "boolean" }).notNull(),
    message: text("message"),
    balance: real("balance"),
    usedQuota: real("used_quota"),
    income: real("income"),
    operationId: text("operation_id"),
    attemptCount: integer("attempt_count").notNull().default(1),
    proxyNode: text("proxy_node"),
    proxyIp: text("proxy_ip"),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
  },
  (table) => ({
    accountIdx: index("idx_checkin_logs_account").on(table.accountId),
    userIdx: index("idx_checkin_logs_user").on(table.userId),
    createdAtIdx: index("idx_checkin_logs_date").on(table.createdAt),
    accountDateIdx: index("idx_checkin_logs_account_date").on(table.accountId, table.createdAt),
    userDateIdx: index("idx_checkin_logs_user_date").on(table.userId, table.createdAt),
  }),
);

export const checkinAttempts = sqliteTable(
  "checkin_attempts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    operationId: text("operation_id").notNull(),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    attemptNumber: integer("attempt_number").notNull(),
    nodeName: text("node_name"),
    nodeType: text("node_type"),
    outboundIp: text("outbound_ip"),
    success: integer("success", { mode: "boolean" }).notNull(),
    statusCode: integer("status_code"),
    message: text("message"),
    durationMs: integer("duration_ms").notNull(),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
  },
  (table) => ({
    operationIdx: index("idx_checkin_attempts_operation").on(table.operationId),
    accountDateIdx: index("idx_checkin_attempts_account_date").on(table.accountId, table.createdAt),
    userDateIdx: index("idx_checkin_attempts_user_date").on(table.userId, table.createdAt),
  }),
);

export const notificationSettings = sqliteTable(
  "notification_settings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    webhookUrl: text("webhook_url").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
  },
  (table) => ({
    userUnique: uniqueIndex("idx_notification_settings_user").on(table.userId),
  }),
);

export const systemSettings = sqliteTable("system_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Account = typeof accounts.$inferSelect;
export type NewAccount = typeof accounts.$inferInsert;
export type CheckinLog = typeof checkinLogs.$inferSelect;
export type CheckinAttempt = typeof checkinAttempts.$inferSelect;
export type NotificationSettings = typeof notificationSettings.$inferSelect;
export type NewNotificationSettings = typeof notificationSettings.$inferInsert;
export type SystemSettings = typeof systemSettings.$inferSelect;
