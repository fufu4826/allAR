"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GENERAL_KEY, normalizeText, uiKey, type ReviewEntry, type ReviewNote, type ReviewSection } from "@/lib/reviewText";
import { saveReviewNote } from "./actions";
import { circle, findText, openTab, readPageText } from "./pageText";

type Draft = { suggestion: string; note: string; approved: boolean; state: "idle" | "saving" | "saved" | "error"; error?: string };
type Filter = "all" | "todo" | "done";
type Preview = { page: string; text: string; fromCode: boolean; key: string; reveal?: string };

const CACHE_KEY = "allar-review-ui-texts-v1";
const CACHE_HOURS = 12;

const emptyDraft: Draft = { suggestion: "", note: "", approved: false, state: "idle" };
const isTouched = (d?: Draft) => !!d && (!!d.suggestion.trim() || !!d.note.trim() || d.approved);

/** Pages whose wording is written in the code (the database text on them is listed per site). */
function codePages(sections: ReviewSection[], entries: ReviewEntry[]) {
  const pages: { path: string; label: string }[] = [
    { path: "/", label: "หน้าแรก" },
    { path: "/map", label: "หน้าแผนที่" },
    { path: "/about", label: "หน้าเกี่ยวกับโครงการ" },
    { path: "/search", label: "หน้าค้นหา" },
  ];
  for (const s of sections) {
    if (s.id === "general") continue;
    pages.push({ path: `/c/${s.id}`, label: `หน้าแหล่งเรียนรู้ (${s.label})` });
    const item = entries.find((e) => e.section === s.id && e.key.startsWith("item:"));
    if (item) pages.push({ path: item.page, label: `หน้าชิ้นงาน (${s.label})` });
  }
  return pages;
}

/** Load a page in a hidden frame and read its wording. */
function readPage(path: string): Promise<string[] | null> {
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.cssText = "position:fixed;left:-20000px;top:0;width:1280px;height:900px;opacity:0;pointer-events:none;border:0";
    let done = false;
    const finish = (texts: string[] | null) => {
      if (done) return;
      done = true;
      frame.remove();
      resolve(texts);
    };
    frame.onload = () => {
      // Let the page's own scripts finish drawing before reading it.
      setTimeout(() => {
        try {
          const doc = frame.contentDocument;
          // A page that could not be framed shows nothing: count it as not read.
          finish(doc && doc.body?.childElementCount ? readPageText(doc).map((p) => p.text) : null);
        } catch {
          finish(null);
        }
      }, 1500);
    };
    setTimeout(() => finish(null), 25000);
    frame.src = path;
    document.body.appendChild(frame);
  });
}

function readCache(): ReviewEntry[] | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as { at: number; entries: ReviewEntry[] };
    if (Date.now() - data.at > CACHE_HOURS * 3600_000 || !Array.isArray(data.entries)) return null;
    return data.entries;
  } catch {
    return null;
  }
}

function writeCache(entries: ReviewEntry[]) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), entries }));
  } catch {
    // Storage can be blocked; the page is only read again next time.
  }
}

export default function ReviewApp({ token, sections, entries: dbEntries, notes }: {
  token: string;
  sections: ReviewSection[];
  entries: ReviewEntry[];
  notes: ReviewNote[];
}) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(notes.map((n) => [n.key, { suggestion: n.suggestion, note: n.note, approved: n.approved, state: "idle" as const }])),
  );
  // The newest drafts for the save timers, which outlive the render that set them.
  const draftsRef = useRef(drafts);
  useEffect(() => { draftsRef.current = drafts; }, [drafts]);

  const [codeEntries, setCodeEntries] = useState<ReviewEntry[] | null>(null);
  const [scan, setScan] = useState({ done: 0, total: 0 });
  const [section, setSection] = useState("general");
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [linkClosed, setLinkClosed] = useState(false);

  // ---- Read the wording that lives in the code from the pages themselves.
  const scanPages = useCallback(async (useCache: boolean) => {
    const cached = useCache ? readCache() : null;
    if (cached) { setCodeEntries(cached); return; }
    setCodeEntries(null);
    const pages = codePages(sections, dbEntries);
    const fromDatabase = new Set(dbEntries.map((e) => normalizeText(e.original)));
    setScan({ done: 0, total: pages.length });
    const found = new Map<string, ReviewEntry>();
    let done = 0;
    let failed = 0;
    const queue = [...pages];
    const worker = async () => {
      for (let p = queue.shift(); p; p = queue.shift()) {
        const texts = await readPage(p.path);
        if (!texts) failed += 1;
        for (const text of texts ?? []) {
          if (fromDatabase.has(text)) continue;
          const key = uiKey(text);
          const prev = found.get(key);
          if (prev) { if (prev.page !== p.path) prev.pages = (prev.pages ?? 1) + 1; continue; }
          found.set(key, { key, section: "general", page: p.path, label: p.label, original: text, pages: 1 });
        }
        done += 1;
        setScan({ done, total: pages.length });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    // Keep page order: entries were found in page order per page; sort by the page list.
    const order = new Map(pages.map((p, i) => [p.path, i]));
    const list = [...found.values()].sort((a, b) => (order.get(a.page) ?? 0) - (order.get(b.page) ?? 0));
    if (!failed && list.length) writeCache(list);
    setCodeEntries(list);
  }, [sections, dbEntries]);

  useEffect(() => {
    // Starts once on load; the scan reports its progress through state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void scanPages(true);
  }, [scanPages]);

  // ---- Saving: a short pause after typing, or at once when a box loses focus.
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const entryByKey = useMemo(() => {
    const map = new Map<string, ReviewEntry>();
    for (const e of dbEntries) map.set(e.key, e);
    for (const e of codeEntries ?? []) map.set(e.key, e);
    map.set(GENERAL_KEY, { key: GENERAL_KEY, section: "general", page: "/", label: "หมายเหตุทั่วไป", original: "" });
    return map;
  }, [dbEntries, codeEntries]);

  const save = useCallback(async (key: string) => {
    clearTimeout(timers.current[key]);
    delete timers.current[key];
    const entry = entryByKey.get(key);
    const d = draftsRef.current[key];
    if (!entry || !d) return;
    setDrafts((prev) => ({ ...prev, [key]: { ...prev[key], state: "saving" } }));
    try {
      const res = await saveReviewNote(token, {
        key, section: entry.section, page: entry.page, label: entry.label,
        original: key.startsWith("ui:") ? entry.original : undefined,
        suggestion: d.suggestion, note: d.note, approved: d.approved,
      });
      if (!res.ok && res.error.includes("ลิงก์นี้ปิดแล้ว")) setLinkClosed(true);
      setDrafts((prev) => ({ ...prev, [key]: { ...prev[key], state: res.ok ? "saved" : "error", error: res.ok ? undefined : res.error } }));
    } catch {
      setDrafts((prev) => ({ ...prev, [key]: { ...prev[key], state: "error", error: "บันทึกไม่สำเร็จ ตรวจการเชื่อมต่ออินเทอร์เน็ตแล้วลองอีกครั้ง" } }));
    }
  }, [entryByKey, token]);

  const change = useCallback((key: string, patch: Partial<Draft>, now = false) => {
    const next = { ...(draftsRef.current[key] ?? emptyDraft), ...patch, state: "idle" as const };
    draftsRef.current = { ...draftsRef.current, [key]: next };
    setDrafts((prev) => ({ ...prev, [key]: next }));
    clearTimeout(timers.current[key]);
    timers.current[key] = setTimeout(() => void save(key), now ? 0 : 900);
  }, [save]);

  // Warn before leaving while something is still unsaved.
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      if (Object.keys(timers.current).length || Object.values(draftsRef.current).some((d) => d.state === "saving")) e.preventDefault();
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, []);

  // ---- What the list shows.
  const allEntries = useMemo(() => [...(codeEntries ?? []), ...dbEntries], [codeEntries, dbEntries]);
  const countFor = (id: string) => {
    const list = allEntries.filter((e) => e.section === id);
    return { total: list.length, done: list.filter((e) => isTouched(drafts[e.key])).length };
  };
  const totalDone = allEntries.filter((e) => isTouched(drafts[e.key])).length;
  const editedCount = allEntries.filter((e) => drafts[e.key]?.suggestion.trim() || drafts[e.key]?.note.trim()).length;

  const visible = useMemo(() => {
    const q = normalizeText(query).toLowerCase();
    return allEntries.filter((e) => {
      if (e.section !== section) return false;
      const touched = isTouched(drafts[e.key]);
      if (filter === "todo" && touched) return false;
      if (filter === "done" && !touched) return false;
      return !q || e.original.toLowerCase().includes(q) || e.label.toLowerCase().includes(q) || (drafts[e.key]?.suggestion ?? "").toLowerCase().includes(q);
    });
  }, [allEntries, section, filter, query, drafts]);

  const general = drafts[GENERAL_KEY] ?? emptyDraft;

  return (
    <div className="review-root min-h-screen bg-paper">
      <header className="sticky top-0 z-30 border-b border-line bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-ink sm:text-xl">ตรวจคำบนเว็บไซต์</h1>
            <p className="text-xs text-muted">แหล่งเรียนรู้และพิพิธภัณฑ์ท้องถิ่นจังหวัดสกลนครเสมือนจริง</p>
          </div>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <div className="text-right">
              <div className="font-semibold text-ink">ตรวจแล้ว {totalDone.toLocaleString("th-TH")} / {allEntries.length.toLocaleString("th-TH")}</div>
              <div className="text-xs text-muted">มีคำแก้หรือหมายเหตุ {editedCount.toLocaleString("th-TH")} รายการ · บันทึกอัตโนมัติ</div>
            </div>
            <div className="hidden h-2 w-32 overflow-hidden rounded-full bg-line sm:block" aria-hidden="true">
              <div className="h-full bg-brand transition-all" style={{ width: `${allEntries.length ? (totalDone / allEntries.length) * 100 : 0}%` }} />
            </div>
          </div>
        </div>
        <nav className="mx-auto flex max-w-[1600px] gap-1.5 overflow-x-auto px-4 pb-3 [scrollbar-width:none]" aria-label="ส่วนของเว็บไซต์">
          {sections.map((s) => {
            const c = countFor(s.id);
            const active = s.id === section;
            return (
              <button key={s.id} type="button" onClick={() => setSection(s.id)} aria-pressed={active}
                className={`shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm ${active ? "border-brand bg-brand text-white" : "border-line bg-white text-ink hover:border-brand"}`}>
                {s.label} <span className={active ? "text-white/80" : "text-muted"}>{c.done}/{c.total}</span>
              </button>
            );
          })}
        </nav>
      </header>

      {linkClosed && (
        <div className="bg-red-600 px-4 py-2 text-center text-sm text-white">ลิงก์นี้ถูกปิดแล้ว ข้อความที่พิมพ์หลังจากนี้จะไม่ถูกบันทึก</div>
      )}

      <div className="mx-auto grid max-w-[1600px] gap-6 px-4 py-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <main className="min-w-0 space-y-4">
          <details className="rounded-2xl border border-line bg-white p-4 text-sm text-ink" open={!totalDone}>
            <summary className="cursor-pointer font-semibold">วิธีตรวจ</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted">
              <li>เลือกส่วนที่จะตรวจจากแถบด้านบน แต่ละกล่องคือข้อความหนึ่งชุดบนเว็บไซต์</li>
              <li>กด <b>ดูในหน้าเว็บ</b> เพื่อเปิดหน้านั้นพร้อมวงข้อความไว้ให้เห็นตำแหน่ง</li>
              <li>ถ้าต้องการแก้ พิมพ์ข้อความใหม่ในช่อง <b>แก้เป็น</b> (กด “คัดลอกคำเดิมมาแก้” เพื่อแก้เฉพาะบางคำ)</li>
              <li>ถ้าข้อความถูกต้องแล้ว ติ๊ก <b>ถูกต้องแล้ว</b> ถ้ามีข้อเสนอแนะอื่น พิมพ์ในช่อง <b>หมายเหตุ</b></li>
              <li>ทุกช่องบันทึกให้อัตโนมัติ ปิดหน้านี้แล้วกลับมาทำต่อได้ด้วยลิงก์เดิม</li>
            </ol>
          </details>

          <section className="rounded-2xl border border-line bg-white p-4">
            <label htmlFor="general-note" className="font-semibold text-ink">หมายเหตุทั่วไปถึงทีมงาน</label>
            <p className="mb-2 text-xs text-muted">เรื่องที่ไม่ได้อยู่ที่ข้อความใดข้อความหนึ่ง เช่น ภาพ สี ลำดับ หรือสิ่งที่อยากให้เพิ่ม</p>
            <textarea id="general-note" rows={3} value={general.note} maxLength={3000}
              onChange={(e) => change(GENERAL_KEY, { note: e.target.value })} onBlur={() => drafts[GENERAL_KEY]?.state === "idle" && void save(GENERAL_KEY)}
              className="review-box w-full rounded-xl border border-line px-3 py-2 text-sm" placeholder="พิมพ์หมายเหตุที่นี่" />
            <SaveState draft={drafts[GENERAL_KEY]} />
          </section>

          <div className="flex flex-wrap items-center gap-2">
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ค้นหาข้อความในส่วนนี้"
              className="min-w-0 flex-1 basis-full rounded-full border border-line bg-white px-4 py-2 text-sm sm:basis-0" />
            <div className="flex overflow-hidden rounded-full border border-line bg-white text-sm" role="group" aria-label="แสดง">
              {([["all", "ทั้งหมด"], ["todo", "ยังไม่ตรวจ"], ["done", "ตรวจแล้ว"]] as const).map(([id, label]) => (
                <button key={id} type="button" onClick={() => setFilter(id)} aria-pressed={filter === id}
                  className={`px-3 py-2 ${filter === id ? "bg-brand text-white" : "text-ink hover:bg-brand-soft"}`}>{label}</button>
              ))}
            </div>
          </div>

          {section === "general" && !codeEntries && (
            <div className="rounded-2xl border border-line bg-white p-6 text-center text-sm text-muted">
              กำลังรวบรวมข้อความจากหน้าต่าง ๆ ของเว็บไซต์ ({scan.done}/{scan.total || "…"} หน้า)
              <div className="mx-auto mt-3 h-2 w-48 overflow-hidden rounded-full bg-line">
                <div className="h-full bg-brand transition-all" style={{ width: `${scan.total ? (scan.done / scan.total) * 100 : 5}%` }} />
              </div>
            </div>
          )}
          {section === "general" && codeEntries && (
            <p className="text-xs text-muted">
              ข้อความในส่วนนี้รวบรวมจากหน้าเว็บโดยอัตโนมัติ (ชื่อและคำอธิบายของแหล่งเรียนรู้และชิ้นงานอยู่ในแถบของแต่ละแหล่ง){" "}
              <button type="button" className="underline hover:text-brand" onClick={() => void scanPages(false)}>รวบรวมใหม่</button>
            </p>
          )}

          {visible.length === 0 && (section !== "general" || codeEntries) && (
            <p className="rounded-2xl border border-dashed border-line p-6 text-center text-sm text-muted">ไม่มีข้อความที่ตรงกับตัวกรอง</p>
          )}

          <ul className="space-y-3">
            {visible.map((entry) => (
              <EntryCard key={entry.key} entry={entry} draft={drafts[entry.key] ?? emptyDraft}
                active={preview?.key === entry.key}
                onChange={(patch, now) => change(entry.key, patch, now)}
                onBlur={() => drafts[entry.key]?.state === "idle" && void save(entry.key)}
                onShow={() => setPreview({ page: entry.page, text: entry.original, fromCode: entry.key.startsWith("ui:"), key: entry.key, reveal: entry.reveal })} />
            ))}
          </ul>
        </main>

        <PagePreview preview={preview} onClose={() => setPreview(null)} />
      </div>
    </div>
  );
}

function SaveState({ draft }: { draft?: Draft }) {
  if (!draft) return null;
  if (draft.state === "saving") return <p className="mt-1 text-xs text-muted">กำลังบันทึก…</p>;
  if (draft.state === "saved") return <p className="mt-1 text-xs text-emerald-700">✓ บันทึกแล้ว</p>;
  if (draft.state === "error") return <p className="mt-1 text-xs text-red-600">{draft.error}</p>;
  return null;
}

function EntryCard({ entry, draft, active, onChange, onBlur, onShow }: {
  entry: ReviewEntry;
  draft: Draft;
  active: boolean;
  onChange: (patch: Partial<Draft>, now?: boolean) => void;
  onBlur: () => void;
  onShow: () => void;
}) {
  const long = entry.original.length > 360;
  const [open, setOpen] = useState(false);
  const touched = isTouched(draft);
  const id = `e-${entry.key.replace(/[^A-Za-z0-9]/g, "-")}`;
  return (
    <li id={id} className={`rounded-2xl border bg-white p-4 shadow-sm transition ${active ? "border-brand ring-2 ring-brand/30" : touched ? "border-emerald-300" : "border-line"}`}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-medium text-ink">{entry.label}</span>
        {entry.pages && entry.pages > 1 && <span className="text-xs text-muted">พบใน {entry.pages} หน้า</span>}
        {draft.approved && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">✓ ถูกต้องแล้ว</span>}
        {draft.suggestion.trim() && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">มีคำแก้</span>}
        <button type="button" onClick={onShow}
          className="ml-auto rounded-full border border-brand px-3 py-1 text-xs font-medium text-brand hover:bg-brand hover:text-white">
          ดูในหน้าเว็บ <span aria-hidden="true">→</span>
        </button>
      </div>

      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">คำเดิม</p>
      <p className={`whitespace-pre-line text-[15px] leading-relaxed text-ink ${long && !open ? "line-clamp-6" : ""}`}>{entry.original}</p>
      {long && (
        <button type="button" className="mt-1 text-xs text-brand underline" onClick={() => setOpen((v) => !v)}>
          {open ? "ย่อ" : "แสดงทั้งหมด"}
        </button>
      )}

      <div className="mt-3 grid gap-3">
        <div>
          <div className="mb-1 flex items-center gap-2">
            <label htmlFor={`${id}-s`} className="text-sm font-semibold text-ink">แก้เป็น</label>
            {!draft.suggestion && (
              <button type="button" className="text-xs text-brand underline" onClick={() => onChange({ suggestion: entry.original, approved: false })}>
                คัดลอกคำเดิมมาแก้
              </button>
            )}
          </div>
          <textarea id={`${id}-s`} rows={long ? 6 : 2} value={draft.suggestion} maxLength={10000}
            onChange={(e) => onChange({ suggestion: e.target.value, approved: e.target.value ? false : draft.approved })} onBlur={onBlur}
            placeholder="ถ้าต้องการแก้ พิมพ์ข้อความใหม่ที่นี่" className="review-box w-full rounded-xl border border-line px-3 py-2 text-[15px] leading-relaxed" />
        </div>
        <div>
          <label htmlFor={`${id}-n`} className="mb-1 block text-sm font-semibold text-ink">หมายเหตุ</label>
          <textarea id={`${id}-n`} rows={1} value={draft.note} maxLength={3000}
            onChange={(e) => onChange({ note: e.target.value })} onBlur={onBlur}
            placeholder="เช่น ขอให้ตรวจข้อมูลกับชุมชนอีกครั้ง" className="review-box w-full rounded-xl border border-line px-3 py-2 text-sm" />
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-3">
        <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={draft.approved} disabled={!!draft.suggestion.trim()}
            onChange={(e) => onChange({ approved: e.target.checked }, true)} className="h-4 w-4 accent-emerald-600" />
          ถูกต้องแล้ว ไม่ต้องแก้
        </label>
        <div className="ml-auto"><SaveState draft={draft.state === "idle" ? undefined : draft} /></div>
      </div>
    </li>
  );
}

/** The page the text is on, with the text circled. Beside the list on a wide screen, full screen on a phone. */
function PagePreview({ preview, onClose }: { preview: Preview | null; onClose: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [loadedPage, setLoadedPage] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "found" | "missing">("idle");
  const [width, setWidth] = useState<"desktop" | "phone">("desktop");

  const run = useRef(0);
  const highlight = useCallback((p: Preview) => {
    setStatus("loading");
    const id = ++run.current;
    const started = Date.now();
    let tabOpened = false;
    const attempt = () => {
      // A newer request took over.
      if (id !== run.current) return;
      const doc = frame.current?.contentDocument;
      // Wait until the page has loaded and its scripts have taken over the HTML.
      if ((!doc || doc.readyState !== "complete" || Date.now() - started < 700) && Date.now() - started < 15000) { setTimeout(attempt, 250); return; }
      // Text in a category that is not the open tab: open that tab first.
      if (doc && p.reveal && !tabOpened && Date.now() - started > 600) tabOpened = openTab(doc, p.reveal);
      const el = doc ? findText(doc, p.text, p.fromCode) : null;
      if (doc && el) { circle(doc, el); setStatus("found"); return; }
      if (Date.now() - started < 10000) setTimeout(attempt, 400);
      else setStatus("missing");
    };
    attempt();
  }, []);

  // A new page loads in the frame; the same page only moves the circle.
  useEffect(() => {
    if (!preview) return;
    const current = (() => {
      try { return frame.current?.contentWindow?.location.pathname ?? null; } catch { return null; }
    })();
    if (current === preview.page && loadedPage === preview.page) { highlight(preview); return; }
    setStatus("loading");
    run.current += 1;
    if (frame.current) frame.current.src = preview.page;
  }, [preview, loadedPage, highlight]);

  const onLoad = () => {
    let path: string | null = null;
    try { path = frame.current?.contentWindow?.location.pathname ?? null; } catch { path = null; }
    setLoadedPage(path);
    if (preview && path === preview.page) highlight(preview);
  };

  const message = {
    idle: "",
    loading: "กำลังเปิดหน้าและหาข้อความ…",
    found: "วงข้อความไว้ด้วยกรอบสีแดง",
    missing: "หาข้อความในหน้านี้ไม่เจอ อาจอยู่ในแท็บหรือเมนูที่ปิดอยู่ ลองเลื่อนหาในหน้า",
  }[status];

  return (
    <aside className={`${preview ? "fixed inset-0 z-50 flex" : "hidden"} flex-col bg-white lg:sticky lg:top-[120px] lg:z-auto lg:flex lg:h-[calc(100vh-136px)] lg:rounded-2xl lg:border lg:border-line lg:shadow-sm`}>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2 text-sm">
        <span className="font-semibold text-ink">ตัวอย่างหน้าเว็บ</span>
        {preview && <code className="max-w-[40%] truncate rounded bg-paper px-2 py-0.5 text-xs text-muted">{preview.page}</code>}
        <div className="ml-auto flex items-center gap-1.5">
          <div className="hidden overflow-hidden rounded-full border border-line text-xs lg:flex">
            {([["desktop", "จอคอม"], ["phone", "มือถือ"]] as const).map(([id, label]) => (
              <button key={id} type="button" onClick={() => setWidth(id)} aria-pressed={width === id}
                className={`px-2.5 py-1 ${width === id ? "bg-ink text-white" : "text-ink"}`}>{label}</button>
            ))}
          </div>
          {preview && (
            <a href={preview.page} target="_blank" rel="noopener" className="rounded-full border border-line px-2.5 py-1 text-xs text-ink hover:border-brand">
              เปิดแท็บใหม่
            </a>
          )}
          {preview && (
            <button type="button" onClick={() => highlight(preview)} className="rounded-full border border-line px-2.5 py-1 text-xs text-ink hover:border-brand">
              วงอีกครั้ง
            </button>
          )}
          <button type="button" onClick={onClose} className="rounded-full bg-ink px-3 py-1 text-xs text-white lg:hidden">ปิด</button>
        </div>
      </div>
      {message && (
        <p className={`px-3 py-1.5 text-xs ${status === "missing" ? "bg-amber-50 text-amber-800" : status === "found" ? "bg-red-50 text-red-700" : "bg-paper text-muted"}`}>{message}</p>
      )}
      <div className="relative min-h-0 flex-1 overflow-hidden bg-paper">
        {!preview && (
          <div className="absolute inset-0 grid place-items-center p-8 text-center text-sm text-muted">
            กด “ดูในหน้าเว็บ” ที่ข้อความใดก็ได้<br />หน้าเว็บจะเปิดที่นี่พร้อมวงข้อความนั้นไว้
          </div>
        )}
        <iframe ref={frame} title="ตัวอย่างหน้าเว็บ" onLoad={onLoad}
          className={`mx-auto block h-full border-0 bg-white ${width === "phone" ? "w-[390px] max-w-full lg:border-x lg:border-line" : "w-full"} ${preview ? "" : "invisible"}`} />
      </div>
    </aside>
  );
}
