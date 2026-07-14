import bcrypt from "bcryptjs";
import { SignJWT } from "jose/jwt/sign";
import { jwtVerify } from "jose/jwt/verify";
import type { NextRequest } from "next/server";

export const AUTH_COOKIE_NAME = "anyrouter_auth";
export const AUTH_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;

export type AuthUser = {
  userId: number;
  username: string;
  role: string;
};

function getJwtSecret() {
  const value = process.env.JWT_SECRET;
  if (!value || value.length < 32) {
    throw new Error("JWT_SECRET must contain at least 32 characters");
  }
  return new TextEncoder().encode(value);
}

export function hashPassword(password: string) {
  return bcrypt.hash(password, 12);
}

export function verifyPassword(password: string, hash: string) {
  return bcrypt.compare(password, hash);
}

export function signToken(user: AuthUser) {
  return new SignJWT({ username: user.username, role: user.role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(user.userId))
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(getJwtSecret());
}

export async function verifyToken(token: string): Promise<AuthUser> {
  const { payload } = await jwtVerify(token, getJwtSecret(), { algorithms: ["HS256"] });
  const userId = Number(payload.sub);
  if (!Number.isInteger(userId) || typeof payload.username !== "string" || typeof payload.role !== "string") {
    throw new Error("Token payload is invalid");
  }
  return { userId, username: payload.username, role: payload.role };
}

export function getRequestToken(request: NextRequest) {
  const authorization = request.headers.get("authorization");
  if (authorization?.startsWith("Bearer ")) {
    return authorization.slice(7).trim();
  }
  return request.cookies.get(AUTH_COOKIE_NAME)?.value ?? null;
}

export async function getAuthenticatedUser(request: NextRequest) {
  const token = getRequestToken(request);
  if (!token) return null;
  try {
    return await verifyToken(token);
  } catch {
    return null;
  }
}

export const authCookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure:
    process.env.AUTH_COOKIE_SECURE === "true" ||
    (process.env.NODE_ENV === "production" && process.env.AUTH_COOKIE_SECURE !== "false"),
  path: "/",
  maxAge: AUTH_COOKIE_MAX_AGE,
};
