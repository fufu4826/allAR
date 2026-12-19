"use server";

import { eq } from "drizzle-orm";
import { db } from "@/db";
import { reviewNotes } from "@/db/schema";
import { databaseValue, isReviewToken, parseDbKey } from "@/lib/review";
import { GENERAL_KEY, NOTE_MAX, normalizeText, SUGGESTION_MAX, UI_KEY, UI_ORIGINAL_MAX, uiKey } from "@/lib/reviewText";

export type SaveInput = {
  key: string;
  section: string;
  page: string;
  label: string;
  /** Only for text in the code; the database's own value is used for the other keys. */
  original?: string;
  suggestion: string;
  note: string;
  approved: boolean;
};

export type SaveResult = { ok: true; savedAt: string } | { ok: false; error: string };

const clip = (value: unknown, max: number) => String(value ?? "").slice(0, max);

/** Save what the reviewer wrote for one piece of text. Anyone with the link may call it. */
export async function saveReviewNote(token: string, input: SaveInput): Promise<SaveResult> {
  if (!(await isReviewToken(String(token)))) return { ok: false, error: "ลิงก์นี้ปิดแล้ว ขอลิงก์ใหม่จากผู้ดูแลระบบ" };

  const key = String(input?.key ?? "");
  const suggestion = clip(input.suggestion, SUGGESTION_MAX).trim();
  const note = clip(input.note, NOTE_MAX).trim();
  const approved = input.approved === true;
  const section = clip(input.section, 64) || "general";
  const page = clip(input.page, 255).startsWith("/") ? clip(input.page, 255) : "/";
  const label = clip(input.label, 255);

  let original: string;
  if (key === GENERAL_KEY) {
    original = "";
  } else if (UI_KEY.test(key)) {
    original = normalizeText(clip(input.original, UI_ORIGINAL_MAX));
    if (!original || uiKey(original) !== key) return { ok: false, error: "บันทึกไม่ได้ ลองโหลดหน้านี้ใหม่" };
  } else {
    const target = parseDbKey(key);
    const value = target && (await databaseValue(target));
    if (value === null || value === undefined || !target) return { ok: false, error: "ไม่พบข้อความนี้แล้ว ลองโหลดหน้านี้ใหม่" };
    original = value;
  }

  // Nothing written and not marked: forget the text again.
  if (!suggestion && !note && !approved) {
    await db.delete(reviewNotes).where(eq(reviewNotes.key, key));
    return { ok: true, savedAt: new Date().toISOString() };
  }

  const values = { section, page, label, original, suggestion: suggestion || null, note: note || null, approved, status: "new" };
  await db.insert(reviewNotes).values({ key, ...values }).onDuplicateKeyUpdate({ set: values });
  return { ok: true, savedAt: new Date().toISOString() };
}
