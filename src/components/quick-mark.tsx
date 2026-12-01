"use client";

import { useState, useTransition } from "react";
import { reportAction } from "@/app/sessions/actions";

// One-tap marking of a past session: "held", or cancelled (on time = no
// charge, late = charged). The written summary can be added later.
export function QuickMark({ sessionId }: { sessionId: string }) {
  const [busy, start] = useTransition();
  const [cancelOpen, setCancelOpen] = useState(false);
  const mark = (status: "held" | "cancelled_ontime" | "cancelled_late") => start(() => reportAction(sessionId, status));
  const btn = "min-h-10 rounded-lg px-3 text-[13px] font-semibold disabled:opacity-50";

  if (cancelOpen)
    return (
      <span className="flex flex-wrap items-center gap-1.5">
        <button type="button" disabled={busy} onClick={() => mark("cancelled_ontime")} className={btn + " border border-field bg-white text-ink"}>
          ביטול בזמן · בלי חיוב
        </button>
        <button type="button" disabled={busy} onClick={() => mark("cancelled_late")} className={btn + " border border-[#C9A48A] bg-white text-alert-ink"}>
          ביטול מאוחר · בחיוב
        </button>
        <button type="button" onClick={() => setCancelOpen(false)} className="min-h-10 px-2 text-[13px] text-muted underline">
          חזרה
        </button>
      </span>
    );

  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <button type="button" disabled={busy} onClick={() => mark("held")} className={btn + " bg-[#2F7457] text-white hover:bg-[#25603F]"}>
        {busy ? "שומר…" : "✓ התקיים"}
      </button>
      <button type="button" disabled={busy} onClick={() => setCancelOpen(true)} className={btn + " border border-field bg-white text-ink"}>
        בוטל
      </button>
    </span>
  );
}
