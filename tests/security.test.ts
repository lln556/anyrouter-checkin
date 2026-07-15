import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";

import { decrypt, encrypt } from "../src/lib/encryption";
import {
  AUTH_COOKIE_NAME,
  getAuthenticatedUser,
  hashPassword,
  signToken,
  verifyPassword,
  verifyToken,
} from "../src/lib/auth";
import {
  extractSessionFromLogin,
  isAuthenticationFailure,
  isCheckinSuccessful,
  normalizeApiUser,
  normalizeSession,
  parseAccountStatsPayload,
  parseBalancePayload,
  parseProfilePayload,
  parseSessionCookie,
} from "../src/lib/anyrouter";

process.env.ENCRYPTION_KEY = "11".repeat(32);
process.env.JWT_SECRET = "test-jwt-secret-with-at-least-32-characters";

test("AES-256-GCM round trips and detects tampering", () => {
  const encrypted = encrypt("credential-value");
  assert.notEqual(encrypted, "credential-value");
  assert.equal(decrypt(encrypted), "credential-value");

  const tampered = Buffer.from(encrypted, "base64");
  tampered[tampered.length - 1] ^= 1;
  assert.throws(() => decrypt(tampered.toString("base64")));
});

test("password hashes verify without retaining plaintext", async () => {
  const hash = await hashPassword("correct horse battery staple");
  assert.equal(hash.includes("correct horse"), false);
  assert.equal(await verifyPassword("correct horse battery staple", hash), true);
  assert.equal(await verifyPassword("wrong password", hash), false);
});

test("JWT round trips the authenticated user", async () => {
  const user = { userId: 42, username: "operator", role: "user" };
  const token = await signToken(user);
  assert.deepEqual(await verifyToken(token), user);
});

test("authenticated sessions use current database approval, role, and version", async () => {
  const user = { userId: 42, username: "operator", role: "user" };
  const token = await signToken(user, "version-1");
  const request = new NextRequest("http://localhost/api/auth/me", {
    headers: { cookie: `${AUTH_COOKIE_NAME}=${token}` },
  });
  const approved = await getAuthenticatedUser(request, async () => ({
    ...user,
    role: "admin",
    approvalStatus: "approved",
    updatedAt: "version-1",
  }));
  assert.deepEqual(approved, { ...user, role: "admin" });
  assert.equal(await getAuthenticatedUser(request, async () => ({
    ...user,
    approvalStatus: "rejected",
    updatedAt: "version-1",
  })), null);
  assert.equal(await getAuthenticatedUser(request, async () => ({
    ...user,
    approvalStatus: "approved",
    updatedAt: "version-2",
  })), null);
});

test("AnyRouter response parsers handle supported payload shapes", () => {
  assert.equal(extractSessionFromLogin({ data: { token: "abc123" } }), "session=abc123");
  assert.equal(normalizeSession("raw-session-token"), "session=raw-session-token");
  assert.equal(normalizeSession("session=raw-session-token; Path=/"), "session=raw-session-token");
  assert.equal(normalizeSession("Bearer raw-session-token"), "session=raw-session-token");
  assert.equal(normalizeSession('"session=raw-session-token"'), "session=raw-session-token");
  assert.equal(normalizeSession("foo=bar"), null);
  assert.equal(normalizeApiUser("12345"), "12345");
  assert.equal(normalizeApiUser("0"), null);
  assert.equal(normalizeApiUser("-1"), null);
  const base64Session =
    "MTc4MzkyMTU0OXxEWDhFQVFMX2dBQUJFQUVRQUFEX2t2LUFBQVVHYzNSeWFXNW5EQVlBQkhKdmJHVURhVzUwQkFJQUFnWnpkSEpwYm1jTUNBQUdjM1JoZEhWekEybHVkQVFDQUFJR2MzUnlhVzVuREFjQUJXZHliM1Z3Qm5OMGNtbHVad3dKQUFka1pXWmhkV3gwQm5OMGNtbHVad3dFQUFKcFpBTnBiblFFQlFEOUJJT3NCbk4wY21sdVp3d0tBQWgxYzJWeWJtRnRaUVp6ZEhKcGJtY01DQUFHUkdGdVkybHV8x974HKuWdJjXRXCG2WmZjG3znXswFtlFaQnSl9m6FQ4=";
  assert.equal(normalizeSession(base64Session), `session=${base64Session}`);
  assert.equal(normalizeSession(`session=${base64Session}`), `session=${base64Session}`);
  assert.deepEqual(parseSessionCookie("session=abc.def-ghi; Path=/; HttpOnly"), {
    name: "session",
    value: "abc.def-ghi",
    serialized: "session=abc.def-ghi",
  });
  assert.equal(parseBalancePayload({ data: { quota: 1_250_000 } }), 2.5);
  assert.deepEqual(parseAccountStatsPayload({ data: { quota: 1_250_000, used_quota: 250_000 } }), {
    balance: 2.5,
    usedQuota: 0.5,
  });
  assert.deepEqual(parseProfilePayload({ data: { id: 12345, username: "alice", quota: 500_000, used_quota: 250_000 } }), {
    username: "alice",
    balance: 1,
    usedQuota: 0.5,
    apiUser: "12345",
  });
  assert.equal(isCheckinSuccessful({ message: "今日已签到" }), true);
  assert.equal(isAuthenticationFailure(200, { message: "请登录后重试" }), true);
  assert.equal(isAuthenticationFailure(200, { message: "无权进行此操作，未提供 New-Api-User" }), true);
  assert.equal(isAuthenticationFailure(403, { message: "AnyRouter 防护/限流拦截（http_ratelimit）" }), false);
});
