export type ApprovalStatus = "pending" | "approved" | "rejected";

export function registrationResponseStatus(status: ApprovalStatus) {
  return status === "pending" ? 202 : 201;
}

export function isLoginAllowedForApprovalStatus(status: ApprovalStatus): {
  allowed: boolean;
  message: string | null;
} {
  if (status === "approved") return { allowed: true, message: null };
  if (status === "rejected") return { allowed: false, message: "账号注册申请已拒绝" };
  return { allowed: false, message: "账号待管理员审批" };
}
