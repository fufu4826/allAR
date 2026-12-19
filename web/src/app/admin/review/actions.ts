"use server";

import { eq } from "drizzle-orm";
import { revalidatePath, revalidateTag, updateTag } from "next/cache";
import { db } from "@/db";
import { reviewNotes } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { closeReviewLinks, createReviewToken, databaseValue, parseDbKey, reviewNoteRow, writeDatabaseValue } from "@/lib/review";
import { COMMUNITY_FIELDS, FIELD_MAX, ITEM_FIELDS } from "@/lib/reviewText";

export type ReviewActionResult = { error?: string } | null;

export async function createReviewLinkAction(): Promise<ReviewActionResult> {
  const admin = await requireAdmin();
  await createReviewToken();
  await audit(admin.id, "create", "review_link");
  revalidatePath("/admin/review");
  return null;
}

export async function closeReviewLinkAction(): Promise<ReviewActionResult> {
  const admin = await requireAdmin();
  await closeReviewLinks();
  await audit(admin.id, "delete", "review_link");
  revalidatePath("/admin/review");
  return null;
}

/** Put the reviewer's wording into the database field it was written for. */
export async function applySuggestionAction(key: string): Promise<ReviewActionResult> {
  const admin = await requireAdmin();
  const row = await reviewNoteRow(String(key));
  const target = row && parseDbKey(row.key);
  if (!row || !target) return { error: "ข้อความนี้แก้จากหน้าแอดมินไม่ได้ (อยู่ในโค้ดของเว็บ)" };
  const value = (row.suggestion ?? "").trim();
  if (!value) return { error: "ยังไม่มีคำแก้" };
  if (value.length > (FIELD_MAX[target.field] ?? 255)) return { error: `คำแก้ยาวเกิน ${FIELD_MAX[target.field]} ตัวอักษร` };
  const before = await databaseValue(target);
  if (before === null) return { error: "ไม่พบข้อมูลนี้บนเว็บแล้ว" };

  await writeDatabaseValue(target, value);
  await db.update(reviewNotes).set({ status: "done" }).where(eq(reviewNotes.key, row.key));
  const fieldLabel = target.kind === "collection" ? (target.field === "name" ? "ชื่อหมวดหมู่" : "คำอธิบายหมวดหมู่")
    : (target.kind === "community" ? COMMUNITY_FIELDS : ITEM_FIELDS).find(([f]) => f === target.field)?.[1] ?? target.field;
  await audit(admin.id, "update", target.kind, target.id, { changed: [`${fieldLabel} (จากการตรวจคำ)`], before, after: value });
  revalidateTag("content", { expire: 0 });
  updateTag("content");
  revalidatePath("/admin/review");
  return null;
}

/** Mark a suggestion handled (changed in the code, or decided against) or open it again. */
export async function setReviewStatusAction(key: string, done: boolean): Promise<ReviewActionResult> {
  await requireAdmin();
  await db.update(reviewNotes).set({ status: done ? "done" : "new" }).where(eq(reviewNotes.key, String(key)));
  revalidatePath("/admin/review");
  return null;
}
