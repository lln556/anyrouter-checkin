export type UserView = { userId: number; username: string; role: string };

export type PendingUserView = {
  id: number;
  username: string;
  role: string;
  approvalStatus: "pending" | "approved" | "rejected";
  createdAt: string;
};

export type ProxySettingView = {
  configuredProxyUrl: string | null;
  effectiveProxyUrl: string | null;
  source: "database" | "env" | "disabled" | "none";
};

export type MihomoSettingView = {
  enabled: boolean;
  configured: boolean;
  maskedSubscriptionUrl: string | null;
  maxRetries: number;
};

export type MihomoRuntimeView = {
  available: boolean;
  currentNode: string | null;
  currentNodeType: string | null;
  nodeCount: number;
  nodes: Array<{
    name: string;
    type: string | null;
    alive: boolean | null;
    delayMs: number | null;
  }>;
  error: string | null;
};

export type CheckinAttemptView = {
  id: number;
  operationId: string;
  accountId: number;
  accountName: string;
  ownerUsername: string;
  attemptNumber: number;
  operationAttemptCount: number;
  nodeName: string | null;
  nodeType: string | null;
  outboundIp: string | null;
  success: boolean;
  statusCode: number | null;
  message: string | null;
  durationMs: number;
  createdAt: string;
};

export type AccountView = {
  id: number;
  username: string;
  apiUser: string;
  balance: number | null;
  usedQuota: number | null;
  lastCheckinAt: string | null;
  lastCheckinStatus: string | null;
  todayCheckinAt: string | null;
  todayCheckinStatus: "success" | "failed" | null;
  todayCheckinMessage: string | null;
  todayCheckinIncome: number | null;
  totalCheckinIncome: number;
  checkinCalendar: CheckinCalendarDayView[];
  checkinCalendarStartMonth: string | null;
  checkinCalendarEndMonth: string | null;
  isActive: boolean;
  sessionRefreshedAt: string | null;
  extraData: unknown;
  createdAt: string;
  updatedAt: string;
};

export type CheckinCalendarDayView = {
  date: string;
  status: "success" | "failed" | null;
  income: number | null;
};

export type PlatformAccountView = {
  id: number;
  username: string;
  ownerUsername: string;
  balance: number | null;
  usedQuota: number | null;
  isActive: boolean;
  lastCheckinAt: string | null;
  lastCheckinStatus: string | null;
  todayCheckinAt: string | null;
  todayCheckinStatus: "success" | "failed" | null;
  todayCheckinMessage: string | null;
  todayCheckinIncome: number | null;
  totalCheckinIncome: number;
  createdAt: string;
};

export type DailyRetryPolicyView = {
  enabled: boolean;
  minMinutes: number;
  maxMinutes: number;
};

export type DailyRetryStateView = {
  status: "idle" | "scheduled" | "running";
  day: string | null;
  nextRetryAt: string | null;
  delayMinutes: number | null;
  pendingAccountCount: number;
};

export type CheckinScheduleView =
  | {
      mode: "daily";
      time: string;
      timezone: string;
      cronExpression: string;
      dailyRetry: DailyRetryPolicyView;
      source: "database" | "default";
    }
  | {
      mode: "interval";
      intervalHours: number;
      timezone: string;
      cronExpression: string;
      dailyRetry: DailyRetryPolicyView;
      source: "database" | "default";
    };

export type PaginationView = {
  page: number;
  pageSize: number;
  total: number;
};

export type CheckinLogView = {
  id: number;
  accountId: number;
  username: string;
  success: boolean;
  message: string | null;
  balance: number | null;
  usedQuota: number | null;
  income: number | null;
  createdAt: string;
};

export type DashboardSnapshotView = {
  stats: {
    activeAccounts: number;
    todaySuccesses: number;
    totalBalance: number;
    totalIncome: number;
    totalUsedQuota: number;
  };
  todayRan: boolean;
  nextRetryAt?: string | null;
  recentLogs: CheckinLogView[];
  schedule: CheckinScheduleView;
};

export type CheckinResultView = {
  accountId: number;
  username: string;
  success: boolean;
  message: string;
  balance: number | null;
  usedQuota: number | null;
  income: number | null;
};

export type NotificationSettingView = {
  configured: boolean;
  enabled: boolean;
  provider: "wecom" | "serverchan" | "generic" | null;
  maskedUrl: string | null;
};

export type WebhookDeliveryView = {
  success: boolean;
  provider: "wecom" | "serverchan" | "generic";
  status: number | null;
  error: string | null;
};
