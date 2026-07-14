import assert from "node:assert/strict";
import test from "node:test";

import { decrypt, encrypt } from "../src/lib/encryption";
import { hashPassword, signToken, verifyPassword, verifyToken } from "../src/lib/auth";
import {
  extractSessionFromLogin,
  isAuthenticationFailure,
  isCheckinSuccessful,
  parseBalancePayload,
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

test("AnyRouter response parsers handle supported payload shapes", () => {
  assert.equal(extractSessionFromLogin({ data: { token: "abc123" } }), "session=abc123");
  assert.equal(parseBalancePayload({ data: { quota: 1_250_000 } }), 2.5);
  assert.equal(isCheckinSuccessful({ message: "今日已签到" }), true);
  assert.equal(isAuthenticationFailure(200, { message: "请登录后重试" }), true);
});
