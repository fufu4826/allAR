import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { and, eq, gte, lt, or, sql } from "drizzle-orm";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { connection } from "next/server";
import { db } from "@/db";
import { admins, loginAttempts, sessions } from "@/db/schema";
import { audit } from "./audit";

const options = { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 };
const duration = 8 * 60 * 60;
const dummyHash = hash("not-a-real-password", { ...options, salt: Buffer.alloc(16, 7) });
export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
export async function hashPassword(pw: string) {
  if (pw.length < 12 || pw.length > 128) throw new Error("Invalid password length");
  return hash(pw, options);
}
export async function verifyPassword(encoded: string, pw: string) {
  try { return await verify(encoded, pw); } catch { return false; }
}
// Client IP for rate limiting and audit. Forwarding headers are client-controlled unless a
// trusted reverse proxy sets them, so they are read only when TRUST_PROXY=true. With one
// proxy (nginx `proxy_add_x_forwarded_for`), the proxy appends the real peer address as
// the LAST entry; earlier entries can be forged by the client, so never use the first one.
export async function getClientIp() {
  if (process.env.TRUST_PROXY !== "true") return "direct";
  const h = await headers();
  const forwarded = h.get("x-forwarded-for")?.split(",").map((part) => part.trim()).filter(Boolean);
  return (forwarded?.at(-1) || h.get("x-real-ip") || "unknown").slice(0, 45);
}
async function cookieOptions() {
  const h = await headers();
  return { httpOnly: true, sameSite: "lax" as const, path: "/", secure: process.env.NODE_ENV === "production" || h.get("x-forwarded-proto")?.split(",")[0].trim() === "https", maxAge: duration };
}
export async function createSession(adminId: string) {
  const token = randomBytes(32).toString("base64url");
  const h = await headers();
  await db.insert(sessions).values({ id: tokenHash(token), adminId, expiresAt: new Date(Date.now() + duration * 1000), ip: await getClientIp(), userAgent: (h.get("user-agent") || "").slice(0, 255) });
  (await cookies()).set("allar_session", token, await cookieOptions());
}
/**
 * The session token sent with this request, or null. Read from the Cookie header rather than
 * cookies(): after a server action posted by a plain HTML form (before the page's scripts have
 * loaded), cookies() in the re-render throws a Next.js invariant error and shows the error page.
 */
export async function sessionToken() {
  const header = (await headers()).get("cookie") ?? "";
  return header.match(/(?:^|;\s*)allar_session=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1] ?? null;
}
export const getCurrentAdmin = cache(async () => {
  // Admin data is per-request: stop prerendering here so no DB call runs at build/PPR time.
  await connection();
  const token = await sessionToken();
  if (!token) return null;
  const id = tokenHash(token);
  const [row] = await db.select({ admin: admins, expiresAt: sessions.expiresAt }).from(sessions).innerJoin(admins, eq(sessions.adminId, admins.id)).where(and(eq(sessions.id, id), eq(admins.isActive, true))).limit(1);
  if (!row) return null;
  if (row.expiresAt.getTime() <= Date.now()) { await db.delete(sessions).where(eq(sessions.id, id)); return null; }
  // Cookie writes are forbidden during Server Component rendering. Renewal is
  // intentionally limited to mutation contexts that can refresh the cookie.
  return row.admin;
});
export async function requireAdmin() { const admin = await getCurrentAdmin(); if (!admin) { const { redirect } = await import("next/navigation"); return redirect("/admin/login"); } return admin; }
export async function destroySession() {
  const store = await cookies(); const token = store.get("allar_session")?.value;
  if (token) await db.delete(sessions).where(eq(sessions.id, tokenHash(token)));
  store.set("allar_session", "", { ...(await cookieOptions()), maxAge: 0 });
}
/** Is this username or address locked out by the failed password attempts of the last 15 minutes? */
export async function passwordGuessLocked(username: string, ip: string) {
  const since = new Date(Date.now() - 15 * 60 * 1000);
  // Counted by the database, so usernames compare the way the sign-in lookup compares them
  // (without case): "Admin" and "ADMIN" are the same account and share one count.
  const [row] = await db.select({
    sameBoth: sql<string>`COALESCE(SUM(${loginAttempts.username} = ${username} AND ${loginAttempts.ip} = ${ip}), 0)`,
    sameIp: sql<string>`COALESCE(SUM(${loginAttempts.ip} = ${ip}), 0)`,
    sameUser: sql<string>`COALESCE(SUM(${loginAttempts.username} = ${username}), 0)`,
  }).from(loginAttempts).where(and(eq(loginAttempts.success, false), gte(loginAttempts.createdAt, since), or(eq(loginAttempts.username, username), eq(loginAttempts.ip, ip))));
  return isLockedOut({ sameBoth: Number(row?.sameBoth ?? 0), sameIp: Number(row?.sameIp ?? 0), sameUser: Number(row?.sameUser ?? 0) });
}
/** Record one password check (sign-in, or the current password on the change-password form). */
export async function recordPasswordAttempt(username: string, ip: string, success: boolean) {
  await db.insert(loginAttempts).values({ username: username.slice(0, 64), ip: ip.slice(0, 45), success });
}
/** Housekeeping after a sign-in: drop expired sessions and attempts too old to matter. Best effort. */
async function pruneAuthRows() {
  try {
    await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
    await db.delete(loginAttempts).where(lt(loginAttempts.createdAt, new Date(Date.now() - 30 * 86_400_000)));
  } catch { console.error("Auth housekeeping failed"); }
}
export async function login(username: string, password: string, ip: string, userAgent: string): Promise<{ ok: true } | { ok: false; reason: "invalid" | "locked" }> {
  username = username.slice(0, 64); ip = ip.slice(0, 45); void userAgent;
  // Locked out: answer before the (deliberately slow) password hash, so a flood of sign-in
  // requests cannot keep the server's CPU and memory busy. The attempt is still recorded.
  if (await passwordGuessLocked(username, ip)) { await recordPasswordAttempt(username, ip, false); return { ok: false, reason: "locked" }; }
  const [admin] = await db.select().from(admins).where(eq(admins.username, username)).limit(1);
  const valid = await verifyPassword(admin?.passwordHash ?? await dummyHash, password.slice(0, 1024));
  const success = !!admin?.isActive && valid;
  await recordPasswordAttempt(username, ip, success);
  if (!success || !admin) return { ok: false, reason: "invalid" };
  await db.update(admins).set({ lastLoginAt: new Date() }).where(eq(admins.id, admin.id));
  await createSession(admin.id); await audit(admin.id, "login", "admin", admin.id);
  await pruneAuthRows();
  return { ok: true };
}

/**
 * Lockout over the failed attempts of the last 15 minutes (counted by passwordGuessLocked).
 * - 5 from the same address for the same username: that person is guessing.
 * - 20 from one address across usernames: that address is trying many accounts.
 * - 50 for one username from any addresses: a spread-out attack on one account.
 * The first rule is per address on purpose, so someone who knows an admin's username cannot
 * lock the real admin out from another network with five wrong passwords.
 * (Without TRUST_PROXY every request has the same address and the first rule is per username.)
 */
export function isLockedOut(failed: { sameBoth: number; sameIp: number; sameUser: number }) {
  return failed.sameBoth >= 5 || failed.sameIp >= 20 || failed.sameUser >= 50;
}
