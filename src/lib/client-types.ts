export type UserView = { userId: number; username: string; role: string };

export type AccountView = {
  id: number;
  username: string;
  balance: number | null;
  lastCheckinAt: string | null;
  lastCheckinStatus: string | null;
  isActive: boolean;
  sessionRefreshedAt: string | null;
  extraData: unknown;
  createdAt: string;
  updatedAt: string;
};

export type CheckinLogView = {
  id: number;
  accountId: number;
  username: string;
  success: boolean;
  message: string | null;
  balance: number | null;
  createdAt: string;
};

export type CheckinResultView = {
  accountId: number;
  username: string;
  success: boolean;
  message: string;
  balance: number | null;
};
