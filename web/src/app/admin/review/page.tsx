import "@fortawesome/fontawesome-free/css/all.min.css";
import { Suspense } from "react";
import { headers } from "next/headers";
import { requireAdmin } from "@/lib/auth";
import { activeReviewToken, databaseValue, parseDbKey, reviewSections } from "@/lib/review";
import { GENERAL_KEY, sitePath } from "@/lib/reviewText";
import { resolveSiteUrl } from "@/lib/siteUrl";
import { db } from "@/db";
import { reviewNotes } from "@/db/schema";
import { CopyLink, LinkButtons, RowButtons } from "./ReviewButtons";

export const metadata = { title: "ตรวจคำ" };

const when = (d: Date) => d.toLocaleString("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

async function ReviewAdmin() {
  await requireAdmin();
  const h = await headers();
  const base = resolveSiteUrl(process.env.SITE_URL, { host: h.get("host"), forwardedHost: h.get("x-forwarded-host"), forwardedProto: h.get("x-forwarded-proto") });
  const [token, sections, rows] = await Promise.all([activeReviewToken(), reviewSections(), db.select().from(reviewNotes)]);
  const url = token ? `${base}/review/${token}` : null;
  const sectionLabel = new Map(sections.map((s) => [s.id, s.label]));
  const order = new Map(sections.map((s, i) => [s.id, i]));

  const general = rows.find((r) => r.key === GENERAL_KEY);
  const withWork = rows.filter((r) => r.key !== GENERAL_KEY && (r.suggestion || r.note));
  const approved = rows.filter((r) => r.approved).length;
  const pending = withWork.filter((r) => r.status !== "done");
  const done = withWork.filter((r) => r.status === "done");
  const sortRows = (list: typeof rows) =>
    [...list].sort((a, b) => (order.get(a.section) ?? 99) - (order.get(b.section) ?? 99) || a.page.localeCompare(b.page) || a.label.localeCompare(b.label));

  // Text that changed on the site after the reviewer read it.
  const current = new Map<string, string | null>();
  await Promise.all(pending.map(async (r) => {
    const target = parseDbKey(r.key);
    if (target) current.set(r.key, await databaseValue(target));
  }));

  const rowList = (list: typeof rows) => (
    <ul className="space-y-3">
      {sortRows(list).map((r) => {
        const isDb = !!parseDbKey(r.key);
        const now = current.get(r.key);
        return (
          <li key={r.key} className={`rounded-2xl border border-l-[6px] bg-white p-4 shadow-sm ${r.status === "done" ? "border-emerald-200 border-l-emerald-500" : r.suggestion ? "border-amber-200 border-l-amber-400" : "border-blue-200 border-l-blue-500"}`}>
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full bg-gray-700 px-2.5 py-0.5 font-medium text-white">{sectionLabel.get(r.section) ?? r.section}</span>
              <span className="rounded-full border border-brand/30 bg-brand-soft px-2.5 py-0.5 font-semibold text-brand-dark">{r.label}</span>
              {r.status === "done"
                ? <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 font-semibold text-white"><i className="fa-solid fa-check mr-1" aria-hidden="true"></i>เสร็จแล้ว</span>
                : r.suggestion
                  ? <span className="rounded-full bg-amber-400 px-2.5 py-0.5 font-semibold text-amber-950"><i className="fa-solid fa-pen mr-1" aria-hidden="true"></i>ขอแก้ข้อความ</span>
                  : <span className="rounded-full bg-blue-600 px-2.5 py-0.5 font-semibold text-white"><i className="fa-solid fa-comment mr-1" aria-hidden="true"></i>มีหมายเหตุ</span>}
              {!isDb && <span className="rounded-full border border-violet-300 bg-violet-50 px-2.5 py-0.5 font-medium text-violet-800"><i className="fa-solid fa-code mr-1" aria-hidden="true"></i>ข้อความในโค้ด ส่งให้ทีมพัฒนาแก้ แล้วกด “จัดการเรียบร้อยแล้ว”</span>}
              <a href={sitePath(r.page)} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand underline"><i className="fa-solid fa-location-dot mr-1" aria-hidden="true"></i>ดูหน้านี้บนเว็บ</a>
              <span className="ml-auto text-muted">{when(r.updatedAt)}</span>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-xl border border-line bg-gray-50 p-3">
                <p className="text-xs font-bold text-muted">ข้อความบนเว็บตอนนี้</p>
                <p className="line-clamp-6 whitespace-pre-line text-sm text-ink">{r.original}</p>
              </div>
              {r.suggestion && (
                <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-3">
                  <p className="text-xs font-bold text-amber-800"><i className="fa-solid fa-arrow-right mr-1" aria-hidden="true"></i>ผู้ตรวจขอแก้เป็น</p>
                  <p className="whitespace-pre-line text-sm font-medium text-ink">{r.suggestion}</p>
                </div>
              )}
            </div>
            {r.note && (
              <p className="mt-3 rounded-xl border-2 border-blue-300 bg-blue-50 p-3 text-sm text-ink"><span className="font-semibold"><i className="fa-solid fa-comment mr-1" aria-hidden="true"></i>หมายเหตุ:</span> {r.note}</p>
            )}
            {isDb && now !== undefined && now !== r.original && r.status !== "done" && (
              <p className="mt-2 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white"><i className="fa-solid fa-triangle-exclamation mr-1" aria-hidden="true"></i>ข้อความบนเว็บเปลี่ยนไปแล้วหลังจากตรวจ ตรวจดูก่อนนำคำแก้ไปใช้</p>
            )}
            <div className="mt-3 flex justify-end">
              <RowButtons itemKey={r.key} canApply={isDb && !!r.suggestion} done={r.status === "done"} />
            </div>
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-ink sm:text-3xl">ตรวจคำ</h1>
        <p className="text-sm text-muted">
          ส่งลิงก์ให้ผู้ตรวจเปิดได้เลยโดยไม่ต้องเข้าสู่ระบบ ผู้ตรวจเห็นข้อความทุกส่วนของเว็บ พิมพ์คำที่อยากแก้และหมายเหตุ แล้วคำแก้จะมาแสดงที่หน้านี้
        </p>
      </div>

      <section className="rounded-2xl border-2 border-brand/50 bg-brand-soft p-5 shadow-sm">
        <h2 className="font-semibold text-brand-dark"><i className="fa-solid fa-link mr-1.5" aria-hidden="true"></i>ลิงก์สำหรับผู้ตรวจ</h2>
        {url ? (
          <>
            <p className="mt-2 break-all rounded-xl border border-brand/30 bg-white px-3 py-2 font-mono text-sm text-ink">{url}</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <CopyLink url={url} />
              <a href={url} target="_blank" rel="noopener" className="inline-flex items-center gap-1.5 rounded-full border-2 border-brand bg-white px-4 py-2 text-sm font-medium text-brand-dark hover:bg-brand-soft"><i className="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>เปิดดูหน้าที่ผู้ตรวจเห็น</a>
              <LinkButtons hasLink />
            </div>
            <p className="mt-2 text-xs text-muted">ใครมีลิงก์นี้ก็พิมพ์คำแก้ได้ ส่งให้เฉพาะผู้ตรวจ และกดปิดลิงก์เมื่อตรวจเสร็จ</p>
          </>
        ) : (
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <p className="text-sm text-muted">ยังไม่มีลิงก์ที่เปิดอยู่</p>
            <LinkButtons hasLink={false} />
          </div>
        )}
      </section>

      <div className="grid gap-3 sm:grid-cols-3">
        {([
          ["รอดำเนินการ", pending.length, "มีคำแก้หรือหมายเหตุที่ยังไม่ได้จัดการ", "fa-hourglass-half", "border-amber-300 bg-amber-50 text-amber-800"],
          ["ดำเนินการแล้ว", done.length, "นำไปใช้แล้วหรือทำเครื่องหมายว่าเสร็จ", "fa-circle-check", "border-emerald-300 bg-emerald-50 text-emerald-800"],
          ["ผู้ตรวจบอกว่าถูกต้อง", approved, "ข้อความที่ไม่ต้องแก้", "fa-thumbs-up", "border-sky-300 bg-sky-50 text-sky-800"],
        ] as const).map(([title, value, note, icon, color]) => (
          <div key={title} className={`rounded-2xl border-2 p-4 shadow-sm ${color}`}>
            <p className="text-sm font-semibold"><i className={`fa-solid ${icon} mr-1.5`} aria-hidden="true"></i>{title}</p>
            <p className="mt-1 text-3xl font-bold">{Number(value).toLocaleString("th-TH")}</p>
            <p className="text-xs opacity-80">{note}</p>
          </div>
        ))}
      </div>

      {general?.note && (
        <section className="rounded-2xl border-2 border-violet-300 bg-violet-50 p-4">
          <h2 className="font-semibold text-violet-900"><i className="fa-solid fa-envelope-open-text mr-1.5" aria-hidden="true"></i>ข้อความทั่วไปจากผู้ตรวจ</h2>
          <p className="mt-1 whitespace-pre-line text-sm text-ink">{general.note}</p>
          <p className="mt-1 text-xs text-muted">{when(general.updatedAt)}</p>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-ink">รอดำเนินการ ({pending.length})</h2>
        {pending.length ? rowList(pending) : <p className="rounded-2xl border border-dashed border-line p-6 text-center text-sm text-muted">ยังไม่มีคำแก้ที่รอดำเนินการ</p>}
      </section>

      {done.length > 0 && (
        <details className="space-y-3">
          <summary className="cursor-pointer text-lg font-semibold text-ink">ดำเนินการแล้ว ({done.length})</summary>
          <div className="mt-3">{rowList(done)}</div>
        </details>
      )}
    </div>
  );
}

export default function ReviewAdminPage() {
  return (
    <Suspense fallback={<p className="text-muted">กำลังโหลด…</p>}>
      <ReviewAdmin />
    </Suspense>
  );
}
