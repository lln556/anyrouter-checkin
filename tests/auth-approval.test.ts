import assert from "node:assert/strict";
import test from "node:test";

import {
  isLoginAllowedForApprovalStatus,
  registrationResponseStatus,
  type ApprovalStatus,
} from "../src/lib/user-approval";

test("new public registrations are created as pending requests", () => {
  assert.equal(registrationResponseStatus("pending"), 202);
});

test("login is allowed only after administrator approval", () => {
  const cases: Array<[ApprovalStatus, boolean, string | null]> = [
    ["approved", true, null],
    ["pending", false, "账号待管理员审批"],
    ["rejected", false, "账号注册申请已拒绝"],
  ];

  for (const [status, allowed, message] of cases) {
    assert.deepEqual(isLoginAllowedForApprovalStatus(status), { allowed, message });
  }
});
