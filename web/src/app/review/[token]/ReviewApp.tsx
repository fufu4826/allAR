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
/** A suggestion that still reads like the current text is not a suggestion yet. */
const hasEdit = (d: Draft | undefined, original: string) => !!d && !!d.suggestion.trim() && normalizeText(d.suggestion) !== normalizeText(original);
const isTouched = (d: Draft | undefined, original: string) => !!d && (hasEdit(d, original) || !!d.note.trim() || d.approved);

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
        suggestion: hasEdit(d, entry.original) ? d.suggestion : "", note: d.note, approved: d.approved,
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
    return { total: list.length, done: list.filter((e) => isTouched(drafts[e.key], e.original)).length };
  };
  const totalDone = allEntries.filter((e) => isTouched(drafts[e.key], e.original)).length;
  const editedCount = allEntries.filter((e) => hasEdit(drafts[e.key], e.original) || drafts[e.key]?.note.trim()).length;

  const visible = useMemo(() => {
    const q = normalizeText(query).toLowerCase();
    return allEntries.filter((e) => {
      if (e.section !== section) return false;
      const touched = isTouched(drafts[e.key], e.original);
      if (filter === "todo" && touched) return false;
      if (filter === "done" && !touched) return false;
      return !q || e.original.toLowerCase().includes(q) || e.label.toLowerCase().includes(q) || (drafts[e.key]?.suggestion ?? "").toLowerCase().includes(q);
    });
  }, [allEntries, section, filter, query, drafts]);

  const general = drafts[GENERAL_KEY] ?? emptyDraft;
  const inSection = allEntries.filter((e) => e.section === section);
  const sectionTodo = inSection.filter((e) => !isTouched(drafts[e.key], e.original)).length;

  /** Scroll to the next text below the screen that is not checked yet (or the first one). */
  const nextTodo = () => {
    const cards = Array.from(document.querySelectorAll<HTMLElement>("li[data-todo='true']"));
    const next = cards.find((c) => c.getBoundingClientRect().top > 170) ?? cards[0];
    if (!next) return;
    next.scrollIntoView({ behavior: "smooth", block: "center" });
    next.classList.remove("review-flash");
    void next.offsetWidth;
    next.classList.add("review-flash");
  };

  return (
    <div className="review-root min-h-screen bg-paper">
      <header className="sticky top-0 z-30 border-b-4 border-brand bg-white/95 shadow-sm backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-brand-dark sm:text-xl"><i className="fa-solid fa-spell-check mr-2" aria-hidden="true"></i>ตรวจคำบนเว็บไซต์</h1>
            <p className="text-xs text-muted">แหล่งเรียนรู้และพิพิธภัณฑ์ท้องถิ่นจังหวัดสกลนครเสมือนจริง</p>
          </div>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <div className="text-right">
              <div className="font-semibold text-ink">ตรวจไปแล้ว <span className="text-lg font-bold text-emerald-600">{totalDone.toLocaleString("th-TH")}</span> จาก {allEntries.length.toLocaleString("th-TH")} ข้อความ</div>
              <div className="text-xs text-muted">ขอแก้หรือมีหมายเหตุ {editedCount.toLocaleString("th-TH")} ข้อความ · <i className="fa-solid fa-cloud-arrow-up" aria-hidden="true"></i> บันทึกให้อัตโนมัติ</div>
            </div>
            <div className="hidden h-3 w-40 overflow-hidden rounded-full bg-gray-200 sm:block" aria-hidden="true">
              <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${allEntries.length ? (totalDone / allEntries.length) * 100 : 0}%` }} />
            </div>
          </div>
        </div>
        <SectionTabs active={section}>
          {sections.map((s) => {
            const c = countFor(s.id);
            const active = s.id === section;
            return (
              <button key={s.id} type="button" onClick={() => setSection(s.id)} aria-pressed={active}
                className={`shrink-0 whitespace-nowrap rounded-full border-2 px-4 py-2 text-sm font-semibold ${active ? "border-brand bg-brand text-white shadow" : c.total > 0 && c.done === c.total ? "border-emerald-500 bg-emerald-50 text-emerald-800" : "border-line bg-white text-ink hover:border-brand"}`}>
                {c.total > 0 && c.done === c.total && <i className="fa-solid fa-circle-check mr-1" aria-hidden="true"></i>}
                {s.label} <span className={`ml-1 rounded-full px-2 py-0.5 text-xs ${active ? "bg-white/25 text-white" : "bg-gray-100 text-muted"}`}>{c.done}/{c.total}</span>
              </button>
            );
          })}
        </SectionTabs>
      </header>

      {linkClosed && (
        <div className="bg-red-600 px-4 py-2 text-center text-sm text-white">ลิงก์นี้ถูกปิดแล้ว ข้อความที่พิมพ์หลังจากนี้จะไม่ถูกบันทึก</div>
      )}

      <div className="mx-auto grid max-w-[1600px] gap-6 px-4 py-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <main className="min-w-0 space-y-4">
          <details className="rounded-2xl border-2 border-brand/40 bg-brand-soft p-4 text-sm text-ink" open={!totalDone}>
            <summary className="cursor-pointer text-base font-semibold"><i className="fa-solid fa-circle-question mr-1.5 text-brand" aria-hidden="true"></i>วิธีตรวจ (อ่านครั้งแรกครั้งเดียว)</summary>
            <ol className="mt-3 space-y-2.5">
              <li className="flex gap-2"><span className="step-no">1</span><span>เลือกส่วนที่จะตรวจจาก<b>แถบด้านบน</b> แล้วอ่านข้อความในแต่ละกล่อง</span></li>
              <li className="flex gap-2"><span className="step-no">2</span><span>อยากรู้ว่าข้อความอยู่ตรงไหนของเว็บ กด <span className="chip-demo border-brand bg-brand text-white"><i className="fa-solid fa-location-dot" aria-hidden="true"></i> ดูตำแหน่งบนเว็บ</span> หน้าเว็บจะเปิดพร้อมวงข้อความด้วยกรอบสีแดง</span></li>
              <li className="flex gap-2"><span className="step-no">3</span><span>เลือกหนึ่งอย่างในแต่ละกล่อง:
                <span className="mt-1.5 flex flex-wrap gap-1.5">
                  <span className="chip-demo border-emerald-500 bg-emerald-50 text-emerald-800"><i className="fa-solid fa-check" aria-hidden="true"></i> ถูกต้อง ไม่ต้องแก้</span>
                  <span className="chip-demo border-amber-400 bg-amber-50 text-amber-900"><i className="fa-solid fa-pen" aria-hidden="true"></i> ขอแก้ข้อความ</span>
                  <span className="chip-demo border-blue-400 bg-blue-50 text-blue-800"><i className="fa-solid fa-comment" aria-hidden="true"></i> เขียนหมายเหตุ</span>
                </span></span></li>
              <li className="flex gap-2"><span className="step-no">4</span><span>ไม่ต้องกดบันทึก ระบบบันทึกให้เอง ปิดหน้านี้แล้วกลับมาทำต่อด้วยลิงก์เดิมได้</span></li>
            </ol>
          </details>

          <section className="rounded-2xl border-2 border-violet-300 bg-violet-50 p-4">
            <label htmlFor="general-note" className="font-semibold text-ink"><i className="fa-solid fa-envelope-open-text mr-1.5 text-violet-600" aria-hidden="true"></i>ฝากข้อความถึงทีมงาน (เรื่องทั่วไป)</label>
            <p className="mb-2 text-xs text-muted">เรื่องที่ไม่ได้อยู่ที่ข้อความใดข้อความหนึ่ง เช่น ภาพ สี ลำดับ หรือสิ่งที่อยากให้เพิ่ม</p>
            <textarea id="general-note" rows={3} value={general.note} maxLength={3000}
              onChange={(e) => change(GENERAL_KEY, { note: e.target.value })} onBlur={() => drafts[GENERAL_KEY]?.state === "idle" && void save(GENERAL_KEY)}
              className="review-box w-full rounded-xl border-2 border-violet-200 bg-white px-3 py-2 text-sm" placeholder="พิมพ์หมายเหตุที่นี่" />
            <SaveState draft={drafts[GENERAL_KEY]} />
          </section>

          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-0 flex-1 basis-full">
              <span className="sr-only">ค้นหาข้อความ</span>
              <i className="fa-solid fa-magnifying-glass pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true"></i>
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ค้นหาคำในส่วนนี้"
                className="w-full rounded-full border border-line bg-white py-2.5 pl-10 pr-4 text-sm" />
            </label>
            <div className="grid w-full grid-cols-3 overflow-hidden rounded-full border border-line bg-white text-xs sm:flex sm:w-auto sm:text-sm" role="group" aria-label="เลือกว่าจะแสดงข้อความไหน">
              {([["all", "ทั้งหมด", inSection.length], ["todo", "ยังไม่ตรวจ", sectionTodo], ["done", "ตรวจแล้ว", inSection.length - sectionTodo]] as const).map(([id, label, n]) => (
                <button key={id} type="button" onClick={() => setFilter(id)} aria-pressed={filter === id}
                  className={`whitespace-nowrap px-2 py-2.5 font-medium sm:px-3.5 ${filter === id ? (id === "done" ? "bg-emerald-600 text-white" : id === "todo" ? "bg-gray-700 text-white" : "bg-brand text-white") : "text-ink hover:bg-brand-soft"}`}>{label} ({n})</button>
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
              <button type="button" className="underline hover:text-brand" onClick={() => void scanPages(false)}>รวบรวมข้อความใหม่อีกครั้ง</button>
            </p>
          )}

          {visible.length === 0 && (section !== "general" || codeEntries) && (
            <p className="rounded-2xl border border-dashed border-line p-6 text-center text-sm text-muted">
              {filter === "todo" && !query ? "ตรวจครบทุกข้อความในส่วนนี้แล้ว เลือกส่วนอื่นจากแถบด้านบนได้เลย" : "ไม่มีข้อความที่ตรงกับคำค้นหรือตัวเลือกที่เลือกไว้"}
            </p>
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

          {sectionTodo > 0 && visible.length > 0 && (
            <div className="pointer-events-none sticky bottom-4 z-20 flex justify-end pt-2">
              <button type="button" onClick={nextTodo}
                className="pointer-events-auto rounded-full bg-brand px-5 py-3 text-sm font-semibold text-white shadow-xl ring-4 ring-white hover:bg-brand-dark">
                <i className="fa-solid fa-arrow-down mr-2" aria-hidden="true"></i>ไปข้อความถัดไปที่ยังไม่ตรวจ (เหลือ {sectionTodo})
              </button>
            </div>
          )}
        </main>

        <PagePreview preview={preview} onClose={() => setPreview(null)} />
      </div>
    </div>
  );
}

/** The section tabs: one row that scrolls sideways, with arrow buttons, the mouse wheel or a swipe. */
function SectionTabs({ active, children }: { active: string; children: React.ReactNode }) {
  const bar = useRef<HTMLElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = bar.current;
    if (!el) return;
    setEdge({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
  }, []);
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    measure();
    // A mouse wheel turns into a sideways scroll.
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || el.scrollWidth <= el.clientWidth) return;
      e.preventDefault();
      el.scrollBy({ left: e.deltaY });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("resize", measure);
    return () => { el.removeEventListener("wheel", onWheel); window.removeEventListener("resize", measure); };
  }, [measure]);
  // Keep the chosen tab in view.
  useEffect(() => {
    bar.current?.querySelector<HTMLElement>("[aria-pressed='true']")?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  }, [active]);
  const scroll = (dir: 1 | -1) => bar.current?.scrollBy({ left: dir * Math.max(200, (bar.current?.clientWidth ?? 400) * 0.7), behavior: "smooth" });
  const arrow = "absolute top-0 z-10 grid h-10 w-10 place-items-center rounded-full border-2 border-brand bg-white text-brand shadow-md hover:bg-brand hover:text-white";
  return (
    <div className="relative mx-auto max-w-[1600px] px-4 pb-3">
      {edge.left && (
        <>
          <div className="pointer-events-none absolute inset-y-0 left-4 w-16 bg-gradient-to-r from-white to-transparent" aria-hidden="true" />
          <button type="button" onClick={() => scroll(-1)} className={`${arrow} left-2`} aria-label="เลื่อนดูส่วนก่อนหน้า">
            <i className="fa-solid fa-chevron-left" aria-hidden="true"></i>
          </button>
        </>
      )}
      <nav ref={bar} onScroll={measure} className="review-tabs flex gap-1.5 overflow-x-auto scroll-smooth pb-1.5" aria-label="ส่วนของเว็บไซต์">
        {children}
      </nav>
      {edge.right && (
        <>
          <div className="pointer-events-none absolute inset-y-0 right-4 w-16 bg-gradient-to-l from-white to-transparent" aria-hidden="true" />
          <button type="button" onClick={() => scroll(1)} className={`${arrow} right-2`} aria-label="เลื่อนดูส่วนถัดไป">
            <i className="fa-solid fa-chevron-right" aria-hidden="true"></i>
          </button>
        </>
      )}
    </div>
  );
}

function SaveState({ draft }: { draft?: Draft }) {
  if (!draft) return null;
  if (draft.state === "saving") return <span className="text-xs text-muted"><i className="fa-solid fa-spinner fa-spin mr-1" aria-hidden="true"></i>กำลังบันทึก…</span>;
  if (draft.state === "saved") return <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800"><i className="fa-solid fa-circle-check mr-1" aria-hidden="true"></i>บันทึกแล้ว</span>;
  if (draft.state === "error") return <span role="alert" className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-semibold text-white"><i className="fa-solid fa-triangle-exclamation mr-1" aria-hidden="true"></i>{draft.error}</span>;
  return null;
}

const STATUS = {
  todo: { text: "ยังไม่ตรวจ", cls: "bg-gray-200 text-gray-700", icon: "fa-regular fa-circle", card: "border-line border-l-gray-300" },
  ok: { text: "ถูกต้องแล้ว", cls: "bg-emerald-600 text-white", icon: "fa-solid fa-check", card: "border-emerald-200 border-l-emerald-500 bg-emerald-50/40" },
  edit: { text: "ขอแก้ข้อความ", cls: "bg-amber-400 text-amber-950", icon: "fa-solid fa-pen", card: "border-amber-200 border-l-amber-400 bg-amber-50/40" },
  note: { text: "มีหมายเหตุ", cls: "bg-blue-600 text-white", icon: "fa-solid fa-comment", card: "border-blue-200 border-l-blue-500 bg-blue-50/40" },
} as const;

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
  const edited = hasEdit(draft, entry.original);
  const [editing, setEditing] = useState(edited);
  const [noting, setNoting] = useState(!!draft.note.trim());
  const editBox = useRef<HTMLTextAreaElement>(null);
  const noteBox = useRef<HTMLTextAreaElement>(null);
  const status = draft.approved ? "ok" : edited ? "edit" : draft.note.trim() ? "note" : "todo";
  const id = `e-${entry.key.replace(/[^A-Za-z0-9]/g, "-")}`;
  const focus = (box: React.RefObject<HTMLTextAreaElement | null>) => setTimeout(() => box.current?.focus(), 30);

  const approve = () => {
    if (draft.approved) { onChange({ approved: false }, true); return; }
    if (edited && !window.confirm("กล่องนี้มีข้อความที่ขอแก้ไว้\nต้องการลบข้อความที่ขอแก้ แล้วบอกว่าข้อความเดิมถูกต้องใช่ไหม?")) return;
    onChange({ approved: true, suggestion: "" }, true);
    setEditing(false);
  };
  const startEdit = () => {
    if (!editing) {
      setEditing(true);
      // Start from the current text, so only the words to change need typing.
      if (!draft.suggestion.trim()) onChange({ suggestion: entry.original, approved: false });
      else if (draft.approved) onChange({ approved: false }, true);
    }
    focus(editBox);
  };
  const cancelEdit = () => { onChange({ suggestion: "" }, true); setEditing(false); };
  const startNote = () => { setNoting(true); focus(noteBox); };
  const removeNote = () => { onChange({ note: "" }, true); setNoting(false); };

  const action = (on: boolean, solid: string, soft: string) =>
    `inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl border-2 px-3 py-3 text-sm font-semibold shadow-sm transition active:scale-[.98] ${on ? solid : soft}`;

  return (
    <li id={id} data-todo={status === "todo"}
      className={`rounded-2xl border border-l-[6px] bg-white p-4 shadow-sm transition sm:p-5 ${STATUS[status].card} ${active ? "ring-4 ring-brand/30" : ""}`}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="rounded-full border border-brand/30 bg-brand-soft px-2.5 py-0.5 text-xs font-semibold text-brand-dark">{entry.label}</span>
        {entry.pages && entry.pages > 1 && <span className="text-xs text-muted">ใช้ใน {entry.pages} หน้า</span>}
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS[status].cls}`}>
          <i className={`${STATUS[status].icon} mr-1`} aria-hidden="true"></i>{STATUS[status].text}
        </span>
        <span className="ml-auto"><SaveState draft={draft.state === "idle" ? undefined : draft} /></span>
      </div>

      <div className="rounded-xl border border-line bg-white px-3.5 py-2.5">
        <p className="text-xs font-bold text-muted">ข้อความบนเว็บตอนนี้</p>
        <p className={`mt-0.5 whitespace-pre-line text-base leading-relaxed text-ink ${long && !open ? "line-clamp-6" : ""}`}>{entry.original}</p>
      </div>
      {long && (
        <button type="button" className="mt-1 text-sm font-medium text-brand underline" onClick={() => setOpen((v) => !v)}>
          {open ? "ย่อข้อความ" : "อ่านข้อความทั้งหมด"}
        </button>
      )}

      <div className="mt-4 grid grid-cols-2 gap-2 2xl:grid-cols-4">
        <button type="button" onClick={onShow} className={action(active, "border-brand-dark bg-brand-dark text-white", "border-brand bg-brand text-white hover:bg-brand-dark")}>
          <i className="fa-solid fa-location-dot" aria-hidden="true"></i>ดูตำแหน่งบนเว็บ
        </button>
        <button type="button" onClick={approve} aria-pressed={draft.approved} className={action(draft.approved, "border-emerald-600 bg-emerald-600 text-white ring-2 ring-emerald-300", "border-emerald-500 bg-emerald-50 text-emerald-800 hover:bg-emerald-100")}>
          <i className="fa-solid fa-check" aria-hidden="true"></i>{draft.approved ? "ถูกต้องแล้ว" : "ถูกต้อง ไม่ต้องแก้"}
        </button>
        <button type="button" onClick={startEdit} aria-pressed={editing} className={action(editing, "border-amber-500 bg-amber-400 text-amber-950 ring-2 ring-amber-200", "border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100")}>
          <i className="fa-solid fa-pen" aria-hidden="true"></i>ขอแก้ข้อความ
        </button>
        <button type="button" onClick={startNote} aria-pressed={noting} className={action(noting, "border-blue-600 bg-blue-600 text-white ring-2 ring-blue-200", "border-blue-400 bg-blue-50 text-blue-800 hover:bg-blue-100")}>
          <i className="fa-solid fa-comment" aria-hidden="true"></i>เขียนหมายเหตุ
        </button>
      </div>

      {editing && (
        <div className="mt-3 rounded-xl border-2 border-amber-400 bg-amber-50 p-3">
          <label htmlFor={`${id}-s`} className="mb-1 block text-sm font-semibold text-amber-900">
            <i className="fa-solid fa-pen mr-1.5" aria-hidden="true"></i>แก้ข้อความในกล่องนี้ได้เลย
          </label>
          <p className="mb-2 text-xs text-amber-900/80">ใส่ข้อความเดิมไว้ให้แล้ว ลบหรือพิมพ์เพิ่มเฉพาะคำที่ต้องการเปลี่ยน</p>
          <textarea ref={editBox} id={`${id}-s`} rows={long ? 8 : 3} value={draft.suggestion} maxLength={10000}
            onChange={(e) => onChange({ suggestion: e.target.value, approved: false })} onBlur={onBlur}
            className="review-box w-full rounded-xl border-2 border-amber-300 bg-white px-3 py-2 text-base leading-relaxed" />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {edited
              ? <span className="rounded-full bg-amber-400 px-2.5 py-0.5 text-xs font-semibold text-amber-950"><i className="fa-solid fa-pen mr-1" aria-hidden="true"></i>มีคำที่ขอแก้แล้ว</span>
              : <span className="text-xs font-medium text-amber-900">ยังไม่ได้เปลี่ยนคำใด แก้ในกล่องด้านบนได้เลย</span>}
            <button type="button" onClick={cancelEdit} className="ml-auto rounded-full border border-amber-400 bg-white px-3.5 py-1.5 text-sm text-amber-900 hover:bg-amber-100">
              <i className="fa-solid fa-rotate-left mr-1.5" aria-hidden="true"></i>ยกเลิก ไม่ขอแก้แล้ว
            </button>
          </div>
        </div>
      )}

      {noting && (
        <div className="mt-3 rounded-xl border-2 border-blue-400 bg-blue-50 p-3">
          <label htmlFor={`${id}-n`} className="mb-2 block text-sm font-semibold text-blue-900">
            <i className="fa-solid fa-comment mr-1.5" aria-hidden="true"></i>หมายเหตุถึงทีมงาน
          </label>
          <textarea ref={noteBox} id={`${id}-n`} rows={2} value={draft.note} maxLength={3000}
            onChange={(e) => onChange({ note: e.target.value })} onBlur={onBlur}
            placeholder="เช่น ขอให้ตรวจข้อมูลกับชุมชนอีกครั้ง" className="review-box w-full rounded-xl border-2 border-blue-200 bg-white px-3 py-2 text-base" />
          <div className="mt-2 flex justify-end">
            <button type="button" onClick={removeNote} className="rounded-full border border-blue-300 bg-white px-3.5 py-1.5 text-sm text-blue-900 hover:bg-blue-100">
              <i className="fa-solid fa-trash-can mr-1.5" aria-hidden="true"></i>ลบหมายเหตุ
            </button>
          </div>
        </div>
      )}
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
    found: "ข้อความที่เลือกอยู่ในกรอบสีแดง",
    missing: "หาข้อความในหน้านี้ไม่เจอ อาจซ่อนอยู่ในแท็บหรือเมนู ลองเลื่อนหาในหน้า หรือกด “วงข้อความอีกครั้ง”",
  }[status];

  return (
    <aside className={`${preview ? "fixed inset-0 z-50 flex" : "hidden"} flex-col bg-white lg:sticky lg:top-[120px] lg:z-auto lg:flex lg:h-[calc(100vh-136px)] lg:rounded-2xl lg:border lg:border-line lg:shadow-sm`}>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2 text-sm">
        <button type="button" onClick={onClose} className="rounded-full bg-brand px-4 py-2 text-sm font-semibold text-white shadow lg:hidden">
          <i className="fa-solid fa-arrow-left mr-1.5" aria-hidden="true"></i>กลับไปที่รายการ
        </button>
        <span className="hidden font-semibold text-ink lg:inline"><i className="fa-solid fa-display mr-1.5 text-brand" aria-hidden="true"></i>หน้าเว็บจริง</span>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <div className="hidden items-center gap-1 text-xs text-muted lg:flex">
            ดูแบบ
            <div className="flex overflow-hidden rounded-full border border-line">
              {([["desktop", "คอมพิวเตอร์", "fa-desktop"], ["phone", "มือถือ", "fa-mobile-screen"]] as const).map(([id, label, icon]) => (
                <button key={id} type="button" onClick={() => setWidth(id)} aria-pressed={width === id}
                  className={`px-3 py-1.5 ${width === id ? "bg-ink text-white" : "text-ink hover:bg-paper"}`}>
                  <i className={`fa-solid ${icon} mr-1`} aria-hidden="true"></i>{label}
                </button>
              ))}
            </div>
          </div>
          {preview && (
            <button type="button" onClick={() => highlight(preview)} className="rounded-full border-2 border-red-300 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100">
              <i className="fa-solid fa-crosshairs mr-1" aria-hidden="true"></i>วงข้อความอีกครั้ง
            </button>
          )}
          {preview && (
            <a href={preview.page} target="_blank" rel="noopener" className="rounded-full border border-line px-3 py-1.5 text-xs text-ink hover:border-brand">
              <i className="fa-solid fa-arrow-up-right-from-square mr-1" aria-hidden="true"></i>เปิดในแท็บใหม่
            </a>
          )}
        </div>
      </div>
      {message && (
        <p className={`px-3 py-1.5 text-xs ${status === "missing" ? "bg-amber-400 font-semibold text-amber-950" : status === "found" ? "bg-red-600 font-semibold text-white" : "bg-paper text-muted"}`}>{message}</p>
      )}
      <div className="relative min-h-0 flex-1 overflow-hidden bg-paper">
        {!preview && (
          <div className="absolute inset-0 grid place-items-center p-8 text-center text-sm text-muted">
            <span>
              <i className="fa-solid fa-location-dot mb-3 block text-3xl text-brand" aria-hidden="true"></i>
              กดปุ่ม “ดูตำแหน่งบนเว็บ” ที่ข้อความใดก็ได้<br />หน้าเว็บจริงจะเปิดที่นี่ พร้อมวงข้อความนั้นด้วยกรอบสีแดง
            </span>
          </div>
        )}
        <iframe ref={frame} title="ตัวอย่างหน้าเว็บ" onLoad={onLoad}
          className={`mx-auto block h-full border-0 bg-white ${width === "phone" ? "w-[390px] max-w-full lg:border-x lg:border-line" : "w-full"} ${preview ? "" : "invisible"}`} />
      </div>
    </aside>
  );
}
