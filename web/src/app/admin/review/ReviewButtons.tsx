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

const btn = "inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium transition disabled:opacity-50";

export function CopyLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" className={`${btn} bg-brand text-white shadow hover:bg-brand-dark`}
      onClick={async () => {
        try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { window.prompt("คัดลอกลิงก์นี้", url); }
      }}>
      <i className={`fa-solid ${copied ? "fa-check" : "fa-copy"}`} aria-hidden="true"></i>
      {copied ? "คัดลอกแล้ว ส่งให้ผู้ตรวจได้เลย" : "คัดลอกลิงก์ไปส่งผู้ตรวจ"}
    </button>
  );
}

export function LinkButtons({ hasLink }: { hasLink: boolean }) {
  const { pending, error, run } = useAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" disabled={pending} className={`${btn} border-2 border-amber-400 bg-white text-amber-900 hover:bg-amber-50`}
        onClick={() => run(createReviewLinkAction, hasLink ? "สร้างลิงก์ใหม่ใช่ไหม?\n\nลิงก์เดิมจะใช้ไม่ได้ทันที แต่คำแก้ที่บันทึกไว้แล้วยังอยู่ครบ" : undefined)}>
        <i className={`fa-solid ${hasLink ? "fa-rotate" : "fa-link"}`} aria-hidden="true"></i>
        {hasLink ? "เปลี่ยนเป็นลิงก์ใหม่" : "สร้างลิงก์ตรวจคำ"}
      </button>
      {hasLink && (
        <button type="button" disabled={pending} className={`${btn} bg-red-600 text-white shadow hover:bg-red-700`}
          onClick={() => run(closeReviewLinkAction, "ปิดลิงก์ตรวจคำใช่ไหม?\n\nคนที่มีลิงก์จะเปิดหน้าตรวจคำไม่ได้อีก คำแก้ที่บันทึกไว้แล้วยังอยู่ครบ")}>
          <i className="fa-solid fa-lock" aria-hidden="true"></i>ปิดลิงก์ (ตรวจเสร็จแล้ว)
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
        <button type="button" disabled={pending} className={`${btn} bg-emerald-600 px-5 text-white shadow hover:bg-emerald-700`}
          onClick={() => run(() => applySuggestionAction(itemKey), "นำคำแก้นี้ไปใช้บนเว็บใช่ไหม?\n\nข้อความบนเว็บจะเปลี่ยนเป็นคำแก้ทันที (ดูค่าเดิมได้ในบันทึกการแก้ไข)")}>
          <i className="fa-solid fa-check-double" aria-hidden="true"></i>{pending ? "กำลังเปลี่ยนข้อความ…" : "ใช้คำแก้นี้บนเว็บ"}
        </button>
      )}
      <button type="button" disabled={pending} className={`${btn} ${done ? "border-2 border-gray-300 bg-white text-gray-700 hover:bg-gray-50" : canApply ? "border-2 border-emerald-500 bg-white text-emerald-800 hover:bg-emerald-50" : "bg-sky-600 text-white shadow hover:bg-sky-700"}`}
        onClick={() => run(() => setReviewStatusAction(itemKey, !done))}>
        <i className={`fa-solid ${done ? "fa-rotate-left" : "fa-circle-check"}`} aria-hidden="true"></i>
        {done ? "ย้ายกลับไปรอดำเนินการ" : "จัดการเรียบร้อยแล้ว"}
      </button>
      {error && <span role="alert" className="w-full text-right text-xs text-red-600">{error}</span>}
    </span>
  );
}
