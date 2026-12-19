import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { databaseEntries, isReviewToken, reviewNoteRows, reviewSections } from "@/lib/review";
import ReviewApp from "./ReviewApp";
import "@fortawesome/fontawesome-free/css/all.min.css";
import "./review.css";

export const metadata: Metadata = {
  title: "ตรวจคำบนเว็บไซต์",
  robots: { index: false, follow: false },
};

export default function ReviewPage({ params }: PageProps<"/review/[token]">) {
  return (
    <Suspense fallback={<p className="p-8 text-center text-muted">กำลังโหลด…</p>}>
      <ReviewContent params={params} />
    </Suspense>
  );
}

async function ReviewContent({ params }: { params: PageProps<"/review/[token]">["params"] }) {
  const { token } = await params;
  await connection();
  if (!(await isReviewToken(token))) notFound();
  const [sections, entries, notes] = await Promise.all([reviewSections(), databaseEntries(), reviewNoteRows()]);
  return <ReviewApp token={token} sections={sections} entries={entries} notes={notes} />;
}
