/**
 * Helpers shared by the wording review page (/review/<token>), its server actions and the admin
 * page. Pure functions only, so the browser and the server agree on keys and the tests can run them.
 */

/** One piece of text the reviewer can comment on. */
export type ReviewEntry = {
  key: string;
  /** "general" for text written in the code, otherwise the learning site's slug. */
  section: string;
  /** The page that shows the text; the preview opens it and circles the text. */
  page: string;
  /** What the text is, e.g. "ชื่อชิ้นงาน" or "หน้าแผนที่". */
  label: string;
  original: string;
  /** Text written in the code: on how many pages it was found. */
  pages?: number;
  /** A tab to open first when the text sits in a closed tab (a category's description). */
  reveal?: string;
};

export type ReviewNote = {
  key: string;
  suggestion: string;
  note: string;
  approved: boolean;
  status: string;
  updatedAt: string;
};

export type ReviewSection = { id: string; label: string };

/** Collapse runs of white space, as the page shows them. */
export function normalizeText(text: string): string {
  return text.replace(/[\s\u00a0\u200b]+/g, " ").trim();
}

/** Text with its numbers blanked, so "12 ชิ้นงาน" and "41 ชิ้นงาน" count as one wording. */
export function wordingOf(text: string): string {
  return normalizeText(text).replace(/[0-9๐-๙]+(?:[.,][0-9๐-๙]+)*/g, "#");
}

/** Two 32-bit FNV-1a hashes (different seeds) as 16 hex digits: a stable key for text in the code. */
export function textHash(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

export const uiKey = (text: string) => `ui:${textHash(wordingOf(text))}`;

/** Worth reviewing: at least two characters and a letter (Thai or Latin). */
export function isReviewableText(text: string): boolean {
  const t = normalizeText(text);
  return t.length >= 2 && /[A-Za-z\u0e01-\u0e2e\u0e30-\u0e4c]/.test(t);
}

/**
 * A page of this site, as the reviewer's browser reports it, or "/" when it is anything else.
 * The admin page turns it into a link, so "//other.site", "/\other.site" and paths with control
 * characters (browsers drop tabs and newlines, which can turn "/\t/x" into "//x") must not pass.
 */
export function sitePath(value: string): string {
  if (!/^\/(?![/\\])/.test(value) || /[\\\u0000-\u001f\u007f]/.test(value)) return "/";
  try {
    return new URL(value, "https://site.invalid").origin === "https://site.invalid" ? value : "/";
  } catch {
    return "/";
  }
}

export const DB_KEY = /^(community|collection|item):([A-Za-z0-9_-]{1,32}):(name|shortName|tagline|tags|location|description)$/;
export const UI_KEY = /^ui:[0-9a-f]{16}$/;
export const GENERAL_KEY = "general:note";

export const COMMUNITY_FIELDS = [
  ["name", "ชื่อแหล่งเรียนรู้"],
  ["shortName", "ชื่อย่อ"],
  ["tagline", "คำโปรย"],
  ["tags", "แท็ก"],
  ["location", "ที่ตั้ง"],
  ["description", "เรื่องราวของแหล่งเรียนรู้"],
] as const;

export const ITEM_FIELDS = [
  ["name", "ชื่อชิ้นงาน"],
  ["description", "คำอธิบายชิ้นงาน"],
] as const;

/** Longest value each database field takes (text columns are limited here to keep requests small). */
export const FIELD_MAX: Record<string, number> = {
  name: 255, shortName: 120, tagline: 255, tags: 255, location: 255, description: 10000,
};

export const SUGGESTION_MAX = 10000;
export const NOTE_MAX = 3000;
export const UI_ORIGINAL_MAX = 2000;
