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
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
});

export const accounts = sqliteTable(
  "accounts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    anyrouterUsername: text("anyrouter_username").notNull(),
    anyrouterPassword: text("anyrouter_password").notNull(),
    sessionCookie: text("session_cookie"),
    sessionRefreshedAt: text("session_refreshed_at"),
    balance: real("balance"),
    lastCheckinAt: text("last_checkin_at"),
    lastCheckinStatus: text("last_checkin_status"),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    extraData: text("extra_data"),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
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
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  },
  (table) => ({
    accountIdx: index("idx_checkin_logs_account").on(table.accountId),
    userIdx: index("idx_checkin_logs_user").on(table.userId),
    createdAtIdx: index("idx_checkin_logs_date").on(table.createdAt),
  }),
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Account = typeof accounts.$inferSelect;
export type NewAccount = typeof accounts.$inferInsert;
export type CheckinLog = typeof checkinLogs.$inferSelect;
