/**
 * Browser-side helpers of the wording review: read the text a page shows (loaded in a frame of
 * the same site) and circle one piece of text in it.
 */
import { isReviewableText, normalizeText, wordingOf } from "@/lib/reviewText";

/** Parts of a page that are not wording: code, icons, the 3D viewer, map tiles. */
const SKIP = "script,style,noscript,template,svg,[hidden],[aria-hidden='true'],model-viewer,.leaflet-container,.leaflet-control-attribution,.item-crumb";

function isInline(el: Element, win: Window) {
  const display = win.getComputedStyle(el).display;
  return display === "inline" || display === "contents";
}

/** The nearest element that is laid out as its own box: a heading, a paragraph, a button... */
function blockOf(el: Element, win: Window): Element {
  let cur: Element = el;
  while (cur.parentElement && cur !== cur.ownerDocument.body && isInline(cur, win)) cur = cur.parentElement;
  return cur;
}

/** The text of a block without the text of the blocks inside it; a line break reads as a space. */
function ownText(block: Element, win: Window): string {
  let out = "";
  const walk = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) out += child.nodeValue ?? "";
      else if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as Element;
        if (el.tagName === "BR") out += " ";
        else if (!el.matches(SKIP) && isInline(el, win)) walk(el);
      }
    }
  };
  walk(block);
  return normalizeText(out);
}

const shown = (el: Element) => el.getClientRects().length > 0;

export type PageText = { text: string; el: Element };

/** Every piece of wording the page shows, in page order. Search boxes add their hint text. */
export function readPageText(doc: Document): PageText[] {
  const win = doc.defaultView;
  if (!win || !doc.body) return [];
  const blocks: Element[] = [];
  const seen = new Set<Element>();
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || !node.nodeValue?.trim() || parent.closest(SKIP)) continue;
    const block = blockOf(parent, win);
    if (!seen.has(block)) { seen.add(block); blocks.push(block); }
  }
  const out: PageText[] = [];
  for (const block of blocks) {
    if (!shown(block)) continue;
    const text = ownText(block, win);
    if (isReviewableText(text)) out.push({ text, el: block });
  }
  for (const input of Array.from(doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input[placeholder],textarea[placeholder]"))) {
    const text = normalizeText(input.placeholder);
    if (shown(input) && isReviewableText(text)) out.push({ text, el: input });
  }
  return out;
}

/** Headings first, then whatever comes first on the page. */
const rank = (el: Element) => {
  const m = /^H([1-6])$/.exec(el.tagName);
  return m ? Number(m[1]) : 9;
};

/** The element that shows this text, or null. */
export function findText(doc: Document, text: string, fromCode: boolean): Element | null {
  const target = normalizeText(text);
  if (!target || !doc.body) return null;
  const pieces = readPageText(doc);
  const same = fromCode
    ? pieces.filter((p) => wordingOf(p.text) === wordingOf(target))
    : pieces.filter((p) => p.text === target);
  if (same.length) return same.sort((a, b) => rank(a.el) - rank(b.el))[0].el;

  // A name shown shortened (a category tab drops its prefix): the longest shown piece it contains.
  if (target.length <= 120) {
    const part = pieces
      .filter((p) => p.text.length >= Math.min(4, target.length) && p.text.length >= target.length * 0.4 && target.includes(p.text))
      .sort((a, b) => b.text.length - a.text.length || rank(a.el) - rank(b.el))[0];
    if (part) return part.el;
  }

  // Long text split over several boxes, or shown with a label in front: the smallest element
  // that holds both its start and its end.
  const head = target.slice(0, 40);
  const tail = target.slice(-30);
  let best: Element | null = null;
  let bestLength = Infinity;
  for (const el of Array.from(doc.body.querySelectorAll("*"))) {
    if (el.closest(SKIP)) continue;
    const content = normalizeText(el.textContent ?? "");
    if (content.length < target.length * 0.6 || content.length >= bestLength) continue;
    if (content.includes(head) && content.includes(tail) && shown(el)) { best = el; bestLength = content.length; }
  }
  return best;
}

const STYLE_ID = "review-highlight-style";

/** Circle the element and scroll it into the middle of the frame. */
export function circle(doc: Document, el: Element) {
  if (!doc.getElementById(STYLE_ID)) {
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      .review-highlight { outline: 4px solid #e11d48 !important; outline-offset: 6px !important; border-radius: 8px;
        background-color: rgba(253, 224, 71, .35) !important; scroll-margin: 120px; animation: review-pulse 1s ease-in-out 3; }
      @keyframes review-pulse { 50% { outline-color: rgba(225, 29, 72, .25); } }`;
    doc.head.appendChild(style);
  }
  for (const old of Array.from(doc.querySelectorAll(".review-highlight"))) old.classList.remove("review-highlight");
  // A long site story is folded on phones: open it so the whole text shows.
  el.closest(".intro-text--folded")?.classList.remove("intro-text--folded");
  el.classList.remove("clamped");
  el.classList.add("review-highlight");
  el.scrollIntoView({ block: "center", behavior: "smooth" });
}

/** Open the tab whose name the hint holds (a category's tab), so text inside it shows. True if one was pressed. */
export function openTab(doc: Document, hint: string): boolean {
  const want = normalizeText(hint);
  const tabs = Array.from(doc.querySelectorAll<HTMLElement>("[role='tab']"));
  for (const tab of tabs) {
    const name = normalizeText(tab.querySelector(".cb-tab-name")?.textContent ?? tab.textContent ?? "").replace(/\s*\d+$/, "");
    if (name.length >= 2 && (want.includes(name) || name.includes(want))) { tab.click(); return true; }
  }
  return false;
}
