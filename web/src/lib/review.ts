import "server-only";

import { randomBytes, timingSafeEqual } from "node:crypto";
import { desc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { collections, communities, items, reviewLinks, reviewNotes } from "@/db/schema";
import { getCommunities } from "@/lib/queries";
import { COMMUNITY_FIELDS, DB_KEY, ITEM_FIELDS, type ReviewEntry, type ReviewNote, type ReviewSection } from "@/lib/reviewText";

const TOKEN = /^[A-Za-z0-9_-]{32,64}$/;

/** The link that works now: the newest one that is not closed. */
export async function activeReviewToken(): Promise<string | null> {
  const [row] = await db.select({ token: reviewLinks.token }).from(reviewLinks)
    .where(isNull(reviewLinks.revokedAt)).orderBy(desc(reviewLinks.createdAt)).limit(1);
  return row?.token ?? null;
}

export async function isReviewToken(token: string): Promise<boolean> {
  if (!TOKEN.test(token)) return false;
  const active = await activeReviewToken();
  if (!active) return false;
  // Constant-time comparison, so response timing says nothing about how much of a guess is right.
  const a = Buffer.from(active);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** A new link; every older one stops working. */
export async function createReviewToken(): Promise<string> {
  const token = randomBytes(24).toString("base64url");
  await db.update(reviewLinks).set({ revokedAt: new Date() }).where(isNull(reviewLinks.revokedAt));
  await db.insert(reviewLinks).values({ token });
  return token;
}

export async function closeReviewLinks() {
  await db.update(reviewLinks).set({ revokedAt: new Date() }).where(isNull(reviewLinks.revokedAt));
}

/** Learning sites whose content the reviewer sees, in the site's order. */
export async function reviewSections(): Promise<ReviewSection[]> {
  const sites = (await getCommunities()).filter((c) => !c.placeholder);
  return [{ id: "general", label: "ข้อความทั่วไปของเว็บ" }, ...sites.map((c) => ({ id: c.slug, label: c.shortName }))];
}

/** Every piece of text the database holds and the public pages show. */
export async function databaseEntries(): Promise<ReviewEntry[]> {
  const sites = (await getCommunities()).filter((c) => !c.placeholder);
  const entries: ReviewEntry[] = [];
  for (const site of sites) {
    const page = `/c/${site.slug}`;
    const values: Record<string, string | null | undefined> = {
      name: site.name, shortName: site.shortName, tagline: site.tagline, tags: site.tags, location: site.location, description: site.description,
    };
    for (const [field, label] of COMMUNITY_FIELDS) {
      const original = values[field];
      if (original) entries.push({ key: `community:${site.id}:${field}`, section: site.slug, page, label, original });
    }
    for (const col of site.collections) {
      entries.push({ key: `collection:${col.id}:name`, section: site.slug, page, label: "ชื่อหมวดหมู่", original: col.name, reveal: col.name });
      if (col.description) {
        entries.push({ key: `collection:${col.id}:description`, section: site.slug, page, label: "คำอธิบายหมวดหมู่", original: col.description, reveal: col.name });
      }
    }
    for (const item of site.items) {
      for (const [field, label] of ITEM_FIELDS) {
        entries.push({ key: `item:${item.id}:${field}`, section: site.slug, page: `${page}/${item.id}`, label, original: item[field] });
      }
    }
  }
  return entries;
}

type DbTarget = { kind: "community" | "collection" | "item"; id: string; field: string };

export function parseDbKey(key: string): DbTarget | null {
  const m = DB_KEY.exec(key);
  if (!m) return null;
  const [, kind, id, field] = m as unknown as [string, DbTarget["kind"], string, string];
  if (kind === "collection" && field !== "name" && field !== "description") return null;
  if (kind === "item" && field !== "name" && field !== "description") return null;
  return { kind, id, field };
}

/** The text a database key points to now, or null when it no longer exists. */
export async function databaseValue(target: DbTarget): Promise<string | null> {
  if (target.kind === "community") {
    const [row] = await db.select().from(communities).where(eq(communities.id, target.id)).limit(1);
    const value = row?.[target.field as keyof typeof row];
    return typeof value === "string" ? value : null;
  }
  if (target.kind === "collection") {
    const [row] = await db.select({ name: collections.name, description: collections.description }).from(collections).where(eq(collections.id, target.id)).limit(1);
    return row ? (target.field === "name" ? row.name : row.description) : null;
  }
  const [row] = await db.select({ name: items.name, description: items.description }).from(items).where(eq(items.id, target.id)).limit(1);
  return row ? (target.field === "name" ? row.name : row.description) : null;
}

/** Write a suggestion into the database field it was made for. */
export async function writeDatabaseValue(target: DbTarget, value: string) {
  if (target.kind === "community") {
    await db.update(communities).set({ [target.field]: value }).where(eq(communities.id, target.id));
  } else if (target.kind === "collection") {
    await db.update(collections).set(target.field === "name" ? { name: value } : { description: value }).where(eq(collections.id, target.id));
  } else {
    await db.update(items).set(target.field === "name" ? { name: value } : { description: value }).where(eq(items.id, target.id));
  }
}

export async function reviewNoteRows(): Promise<ReviewNote[]> {
  const rows = await db.select().from(reviewNotes);
  return rows.map((r) => ({
    key: r.key, suggestion: r.suggestion ?? "", note: r.note ?? "", approved: r.approved, status: r.status,
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function reviewNoteRow(key: string) {
  const [row] = await db.select().from(reviewNotes).where(eq(reviewNotes.key, key)).limit(1);
  return row ?? null;
}

