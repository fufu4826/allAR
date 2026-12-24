import { test } from "node:test";
import assert from "node:assert/strict";
import { DB_KEY, isReviewableText, normalizeText, sitePath, textHash, UI_KEY, uiKey, wordingOf } from "./reviewText";

test("normalizeText collapses white space the way the page shows it", () => {
  assert.equal(normalizeText("  เปิดประตูสู่\n   5 แหล่งเรียนรู้\u00a0 "), "เปิดประตูสู่ 5 แหล่งเรียนรู้");
});

test("wordingOf ignores numbers, Thai digits included", () => {
  assert.equal(wordingOf("41 ชิ้นงาน"), wordingOf("12 ชิ้นงาน"));
  assert.equal(wordingOf("เข้าชม ๑,๒๐๐ ครั้ง"), "เข้าชม # ครั้ง");
  assert.notEqual(wordingOf("ดูทั้งหมด"), wordingOf("ดูบางส่วน"));
});

test("uiKey is stable and well formed", () => {
  assert.equal(uiKey("ค้นหาชิ้นงาน"), uiKey("  ค้นหาชิ้นงาน "));
  assert.match(uiKey("ค้นหาชิ้นงาน"), UI_KEY);
  assert.equal(textHash("abc"), textHash("abc"));
  assert.notEqual(textHash("abc"), textHash("abd"));
});

test("isReviewableText skips numbers, symbols and single letters", () => {
  assert.equal(isReviewableText("12"), false);
  assert.equal(isReviewableText("·"), false);
  assert.equal(isReviewableText("ก"), false);
  assert.equal(isReviewableText("AR"), true);
  assert.equal(isReviewableText("แผนที่"), true);
});

test("DB_KEY accepts only the fields the review covers", () => {
  assert.match("item:abc123:description", DB_KEY);
  assert.match("community:x1:tagline", DB_KEY);
  assert.doesNotMatch("item:abc:modelPath", DB_KEY);
  assert.doesNotMatch("item:a b:name", DB_KEY);
});

test("sitePath keeps this site's pages and turns everything else into /", () => {
  assert.equal(sitePath("/c/nonhom/abc?tab=x#top"), "/c/nonhom/abc?tab=x#top");
  assert.equal(sitePath("/"), "/");
  for (const bad of ["//evil.example", "/\\evil.example", "/\t/evil.example", "/\n/evil.example", "https://evil.example", "javascript:alert(1)", "", "c/nonhom"]) {
    assert.equal(sitePath(bad), "/", bad);
  }
});
