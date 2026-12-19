import "@fortawesome/fontawesome-free/css/all.min.css";
import { Suspense } from "react";
import { headers } from "next/headers";
import { requireAdmin } from "@/lib/auth";
import { activeReviewToken, databaseValue, parseDbKey, reviewSections } from "@/lib/review";
import { GENERAL_KEY } from "@/lib/reviewText";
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
          <li key={r.key} className="rounded-2xl border border-line bg-white p-4 shadow-sm">
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full bg-paper px-2 py-0.5 text-muted">{sectionLabel.get(r.section) ?? r.section}</span>
              <span className="rounded-full bg-brand-soft px-2 py-0.5 font-medium text-ink">{r.label}</span>
              {!isDb && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-gray-600">ข้อความในโค้ด ส่งให้ทีมพัฒนาแก้ แล้วกด “จัดการเรียบร้อยแล้ว”</span>}
              <a href={r.page} target="_blank" rel="noopener" className="text-brand underline"><i className="fa-solid fa-location-dot mr-1" aria-hidden="true"></i>ดูหน้านี้บนเว็บ</a>
              <span className="ml-auto text-muted">{when(r.updatedAt)}</span>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <p className="text-xs font-semibold text-muted">ข้อความบนเว็บตอนนี้</p>
                <p className="line-clamp-6 whitespace-pre-line text-sm text-ink">{r.original}</p>
              </div>
              <div>
                <p className="text-xs font-semibold text-amber-800">ผู้ตรวจขอแก้เป็น</p>
                {r.suggestion
                  ? <p className="whitespace-pre-line rounded-lg bg-amber-50 p-2 text-sm text-ink">{r.suggestion}</p>
                  : <p className="text-sm text-muted">ไม่ได้ขอแก้ข้อความ (มีแค่หมายเหตุ)</p>}
              </div>
            </div>
            {r.note && (
              <p className="mt-3 rounded-lg bg-blue-50 p-2 text-sm text-ink"><span className="font-semibold"><i className="fa-solid fa-comment mr-1" aria-hidden="true"></i>หมายเหตุ:</span> {r.note}</p>
            )}
            {isDb && now !== undefined && now !== r.original && r.status !== "done" && (
              <p className="mt-2 text-xs text-amber-700">ข้อความบนเว็บเปลี่ยนไปแล้วหลังจากตรวจ ตรวจดูก่อนนำคำแก้ไปใช้</p>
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

      <section className="rounded-2xl border border-line bg-white p-5 shadow-sm">
        <h2 className="font-semibold text-ink">ลิงก์สำหรับผู้ตรวจ</h2>
        {url ? (
          <>
            <p className="mt-2 break-all rounded-xl bg-paper px-3 py-2 font-mono text-sm text-ink">{url}</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <CopyLink url={url} />
              <a href={url} target="_blank" rel="noopener" className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-4 py-2 text-sm font-medium text-ink hover:border-brand"><i className="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>เปิดดูหน้าที่ผู้ตรวจเห็น</a>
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
        {[["รอดำเนินการ", pending.length, "มีคำแก้หรือหมายเหตุที่ยังไม่ได้จัดการ"], ["ดำเนินการแล้ว", done.length, "นำไปใช้แล้วหรือทำเครื่องหมายว่าเสร็จ"], ["ผู้ตรวจบอกว่าถูกต้อง", approved, "ข้อความที่ไม่ต้องแก้"]].map(([title, value, note]) => (
          <div key={String(title)} className="rounded-2xl border border-line bg-white p-4 shadow-sm">
            <p className="text-sm text-muted">{title}</p>
            <p className="mt-1 text-2xl font-bold text-ink">{Number(value).toLocaleString("th-TH")}</p>
            <p className="text-xs text-muted">{note}</p>
          </div>
        ))}
      </div>

      {general?.note && (
        <section className="rounded-2xl border border-blue-200 bg-blue-50 p-4">
          <h2 className="font-semibold text-ink">หมายเหตุทั่วไปจากผู้ตรวจ</h2>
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
