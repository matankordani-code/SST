"use client";

import { createContext, useContext, useState } from "react";

// Search and quick filters for the clients list (phone cards and the desktop
// table share one search box). Each row says which filters it belongs to.
export type ClientTag = "needs" | "debt" | "renew" | "report";

const FILTERS: { id: ClientTag | "all"; label: string }[] = [
  { id: "all", label: "הכול" },
  { id: "needs", label: "דורשים טיפול" },
  { id: "report", label: "לא דווח" },
  { id: "debt", label: "ממתינים לתשלום" },
  { id: "renew", label: "כרטיסייה לחידוש" },
];

const Ctx = createContext<{ q: string; f: ClientTag | "all" }>({ q: "", f: "all" });

export function ClientFilter({ counts, children }: { counts: Record<ClientTag, number>; children: React.ReactNode }) {
  const [q, setQ] = useState("");
  const [f, setF] = useState<ClientTag | "all">("all");
  return (
    <Ctx.Provider value={{ q: q.trim(), f }}>
      <div className="flex flex-col gap-2">
        <label className="relative">
          <span className="sr-only">חיפוש מטופל</span>
          <svg viewBox="0 0 24 24" className="pointer-events-none absolute start-3 top-1/2 size-5 -translate-y-1/2 text-muted" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="חיפוש מטופל, הורה או טלפון"
            className="min-h-11 w-full rounded-xl border border-field bg-white ps-10 pe-3 text-[15px] text-ink"
          />
        </label>
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]" role="group" aria-label="סינון">
          {FILTERS.map((x) => {
            const n = x.id === "all" ? null : counts[x.id];
            const on = f === x.id;
            return (
              <button
                key={x.id}
                type="button"
                aria-pressed={on}
                onClick={() => setF(x.id)}
                className={
                  "flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] " +
                  (on ? "border-primary bg-primary text-white" : "border-line bg-white text-ink hover:bg-sand")
                }
              >
                {x.label}
                {n !== null && n > 0 && (
                  <span className={"rounded-full px-1.5 text-[11px] tabular-nums " + (on ? "bg-white/25" : "bg-alert-bg text-alert-ink")}>{n}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>
      {children}
    </Ctx.Provider>
  );
}

// One client (a card or a table row): shown only if it matches the search and filter.
export function FilterItem({ text, tags, children }: { text: string; tags: ClientTag[]; children: React.ReactNode }) {
  const { q, f } = useContext(Ctx);
  if (f !== "all" && !tags.includes(f)) return null;
  if (q && !text.toLowerCase().includes(q.toLowerCase())) return null;
  return <>{children}</>;
}

// "No clients match" line, for the phone list.
export function NoMatch({ items }: { items: { text: string; tags: ClientTag[] }[] }) {
  const { q, f } = useContext(Ctx);
  const any = items.some((i) => (f === "all" || i.tags.includes(f)) && (!q || i.text.toLowerCase().includes(q.toLowerCase())));
  return any ? null : <p className="py-2 text-sm text-muted">אין מטופלים שמתאימים לחיפוש.</p>;
}
