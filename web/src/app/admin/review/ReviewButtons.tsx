"use client";

import { useState, useTransition } from "react";
import { applySuggestionAction, closeReviewLinkAction, createReviewLinkAction, setReviewStatusAction, type ReviewActionResult } from "./actions";

function useAction() {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const run = (fn: () => Promise<ReviewActionResult>, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setError("");
    start(async () => {
      const res = await fn();
      if (res?.error) setError(res.error);
    });
  };
  return { pending, error, run };
}

const btn = "rounded-full px-3.5 py-1.5 text-xs font-medium transition disabled:opacity-50";

export function CopyLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" className={`${btn} bg-brand text-white hover:bg-brand-dark`}
      onClick={async () => {
        try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { window.prompt("คัดลอกลิงก์นี้", url); }
      }}>
      {copied ? "✓ คัดลอกแล้ว" : "คัดลอกลิงก์"}
    </button>
  );
}

export function LinkButtons({ hasLink }: { hasLink: boolean }) {
  const { pending, error, run } = useAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" disabled={pending} className={`${btn} border border-line bg-white text-ink hover:border-brand`}
        onClick={() => run(createReviewLinkAction, hasLink ? "สร้างลิงก์ใหม่ใช่ไหม?\n\nลิงก์เดิมจะใช้ไม่ได้ทันที แต่คำแก้ที่บันทึกไว้แล้วยังอยู่ครบ" : undefined)}>
        {hasLink ? "สร้างลิงก์ใหม่" : "สร้างลิงก์ตรวจคำ"}
      </button>
      {hasLink && (
        <button type="button" disabled={pending} className={`${btn} border border-red-200 bg-red-50 text-red-700 hover:bg-red-100`}
          onClick={() => run(closeReviewLinkAction, "ปิดลิงก์ตรวจคำใช่ไหม?\n\nคนที่มีลิงก์จะเปิดหน้าตรวจคำไม่ได้อีก คำแก้ที่บันทึกไว้แล้วยังอยู่ครบ")}>
          ปิดลิงก์
        </button>
      )}
      {error && <span role="alert" className="text-xs text-red-600">{error}</span>}
    </span>
  );
}

export function RowButtons({ itemKey, canApply, done }: { itemKey: string; canApply: boolean; done: boolean }) {
  const { pending, error, run } = useAction();
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-2">
      {canApply && !done && (
        <button type="button" disabled={pending} className={`${btn} bg-brand text-white hover:bg-brand-dark`}
          onClick={() => run(() => applySuggestionAction(itemKey), "นำคำแก้นี้ไปใช้บนเว็บใช่ไหม?\n\nข้อความบนเว็บจะเปลี่ยนเป็นคำแก้ทันที (ดูค่าเดิมได้ในบันทึกการแก้ไข)")}>
          {pending ? "กำลังทำ…" : "นำคำแก้ไปใช้บนเว็บ"}
        </button>
      )}
      <button type="button" disabled={pending} className={`${btn} border border-line bg-white text-ink hover:border-brand`}
        onClick={() => run(() => setReviewStatusAction(itemKey, !done))}>
        {done ? "ย้อนกลับเป็นรอดำเนินการ" : "ทำเครื่องหมายว่าเสร็จแล้ว"}
      </button>
      {error && <span role="alert" className="w-full text-right text-xs text-red-600">{error}</span>}
    </span>
  );
}
