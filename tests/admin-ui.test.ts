import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

function read(path: string) {
  assert.ok(fs.existsSync(path), `${path} should exist`);
  return fs.readFileSync(path, "utf8");
}

test("admin account page renders the platform account list entry", () => {
  const page = read("src/app/admin/accounts/page.tsx");

  assert.match(page, /import \{ PlatformAccountList \}/);
  assert.match(page, /export default function AdminAccountsPage\(\)/);
  assert.match(page, /return <PlatformAccountList \/>/);
});

test("admin account page exposes proxy settings and registration approval controls", () => {
  const list = read("src/components/admin/platform-account-list.tsx");
  const controls = read("src/components/admin/admin-control-panel.tsx");

  assert.match(list, /AdminControlPanel/);
  assert.match(controls, /\/api\/admin\/settings\/proxy/);
  assert.match(controls, /\/api\/admin\/users/);
  assert.match(controls, /本机代理地址/);
  assert.match(controls, /注册审批/);
  assert.match(controls, /approve/);
  assert.match(controls, /reject/);
});

test("registration form submits an approval request instead of logging in immediately", () => {
  const form = read("src/components/auth/auth-form.tsx");

  assert.match(form, /提交注册申请/);
  assert.match(form, /等待管理员审批/);
  assert.match(form, /mode === "register"/);
  assert.match(form, /setSuccess/);
});

test("registration form keeps a stable form reference before async reset", () => {
  const form = read("src/components/auth/auth-form.tsx");

  assert.match(form, /const form = event\.currentTarget/);
  assert.match(form, /new FormData\(form\)/);
  assert.match(form, /form\.reset\(\)/);
  assert.doesNotMatch(form, /event\.currentTarget\.reset\(\)/);
});

test("desktop and mobile navigation append platform accounts only for admins", () => {
  const sidebar = read("src/components/layout/sidebar.tsx");
  const mobileNav = read("src/components/layout/mobile-nav.tsx");

  assert.match(sidebar, /useAuth\(\)/);
  assert.match(sidebar, /user\?\.role === "admin"/);
  assert.match(sidebar, /href: "\/admin\/accounts"/);
  assert.match(sidebar, /label: "平台账号"/);
  assert.match(sidebar, /ShieldCheck/);
  assert.match(sidebar, /export const baseNavigation/);
  assert.match(sidebar, /export function getNavigationItems/);

  assert.match(mobileNav, /useAuth\(\)/);
  assert.match(mobileNav, /getNavigationItems\(user\?\.role\)/);
  assert.match(mobileNav, /gridTemplateColumns:\s*`repeat\(\$\{items\.length\}/);
});

test("header renders a role-aware Chinese role label", () => {
  const header = read("src/components/layout/header.tsx");

  assert.match(header, /user\?\.role === "admin"/);
  assert.match(header, /管理员/);
  assert.match(header, /普通用户/);
});

test("platform account list is read-only and never fetches before admin auth is confirmed", () => {
  const list = read("src/components/admin/platform-account-list.tsx");

  assert.match(list, /export function PlatformAccountList\(\)/);
  assert.match(list, /const PAGE_SIZE = 20/);
  assert.match(list, /useAuth\(\)/);
  assert.match(list, /if \(loading\) return/);
  assert.match(list, /if \(user\?\.role !== "admin"\)/);
  assert.match(list, /if \(!shouldRequestAdminAccounts\(loading, user\?\.role\)\) return/);
  assert.match(list, /apiFetch<\{ accounts: PlatformAccountView\[\]; pagination: PaginationView \}>/);
  assert.match(list, /\/api\/admin\/accounts\?page=\$\{page\}&pageSize=\$\{PAGE_SIZE\}/);
  assert.doesNotMatch(list, /method:\s*"(POST|PUT|PATCH|DELETE)"/);
  assert.doesNotMatch(list, /onCheckedChange/);
});
