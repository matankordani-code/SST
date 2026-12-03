"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import type { PilotRow } from "@/lib/pilot-parse";
import { PAYMENT_LABEL, PAYMENT_METHODS, type PaymentMethod } from "@/lib/clients";
import { importPilotAction, type PilotResult } from "./actions";

const DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי"];
const cell = "min-h-10 w-full rounded-md border border-field bg-white px-2 text-sm";

// Preview of the pilot file: what will be created, completed and booked.
// Nothing is saved until "ייבוא" is pressed.
export function PilotImporter({
  initialRows,
  therapistId,
  clients,
}: {
  initialRows: PilotRow[];
  therapistId: string;
  clients: { id: string; full_name: string; therapist_id: string }[];
}) {
  const [rows, setRows] = useState(initialRows);
  const [result, setResult] = useState<PilotResult | null>(null);
  const [pending, start] = useTransition();

  const mine = useMemo(() => clients.filter((c) => c.therapist_id === therapistId), [clients, therapistId]);
  const existing = new Set(mine.map((c) => c.full_name.trim()));
  const inFile = new Set(rows.map((r) => r.name.trim()));
  const missing = mine.filter((c) => !inFile.has(c.full_name.trim()));
  const [deactivate, setDeactivate] = useState<string[]>(() => missing.map((c) => c.id));

  const update = (i: number, patch: Partial<PilotRow>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const count = rows.filter((r) => r.include).length;
  const fmt = (d: string) => `${Number(d.slice(8, 10))}.${Number(d.slice(5, 7))}`;

  if (result)
    return (
      <div role="status" className="flex flex-col gap-1.5 rounded-lg bg-[#E4F1E6] px-4 py-3 text-sm text-[#22582C]">
        <strong className="text-base">הייבוא הסתיים ✓</strong>
        {result.created.length > 0 && <span>נוספו {result.created.length} מטופלים חדשים: {result.created.join(", ")}</span>}
        {result.updated.length > 0 && <span>עודכנו {result.updated.length} מטופלים קיימים: {result.updated.join(", ")}</span>}
        <span>נקבעו {result.scheduled} טיפולים ביומן.</span>
        {result.deactivated > 0 && <span>הועברו ללא פעילים: {result.deactivated}</span>}
        {result.failed.length > 0 && <span className="font-semibold text-alert-ink">לא הצליח: {result.failed.join(", ")}</span>}
        <Link href="/owner/clinic" className="font-semibold text-primary underline">
          ל&quot;הקליניקה שלי&quot;
        </Link>
      </div>
    );

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">
        בדוק כל שורה ותקן אם צריך, במיוחד <strong>כמה נוצלו מהכרטיסייה</strong>. מטופל שכבר קיים יעודכן (בלי כפילות). מטופל עם יום ושעה
        קבועים יקבל טיפול ביומן כל שבוע, 12 שבועות קדימה, והטיפולים העתידיים הישנים שלו יוחלפו. לא נשלח שום מייל.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1080px] border-collapse text-sm">
          <thead>
            <tr className="text-right text-[13px] text-muted">
              {["לייבא", "מטופל", "מצב", "הורה / משלם", "טלפון", "אופן תשלום", "מחיר", "נוצלו מהכרטיסייה", "טיפול קבוע", "מתאריך"].map((t) => (
                <th key={t} className="border-b border-line px-2 py-2 font-medium">
                  {t}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const size = r.method === "card4" ? 4 : r.method === "card10" ? 10 : 0;
              return (
                <tr key={i} className={"border-b border-[#EDE4D3] " + (r.include ? "" : "opacity-50")}>
                  <td className="px-2 py-1.5">
                    <input type="checkbox" checked={r.include} onChange={(e) => update(i, { include: e.target.checked })} aria-label={`לייבא את ${r.name}`} className="size-5 accent-primary" />
                  </td>
                  <td className="px-2 py-1.5 font-semibold">{r.name}</td>
                  <td className="px-2 py-1.5">
                    {existing.has(r.name.trim()) ? (
                      <span className="rounded-full bg-sand px-2 py-0.5 text-[12px]">קיים · יעודכן</span>
                    ) : (
                      <span className="rounded-full bg-[#E4F1E6] px-2 py-0.5 text-[12px] text-[#22582C]">חדש</span>
                    )}
                  </td>
                  <td className="px-2 py-1.5">
                    <input value={r.payer} onChange={(e) => update(i, { payer: e.target.value })} aria-label="משלם" placeholder="משלם בעצמו" className={cell} />
                  </td>
                  <td className="px-2 py-1.5">
                    <input value={r.phone} onChange={(e) => update(i, { phone: e.target.value })} aria-label="טלפון" dir="ltr" className={cell + " w-32"} />
                  </td>
                  <td className="px-2 py-1.5">
                    <select value={r.method} onChange={(e) => update(i, { method: e.target.value as PaymentMethod })} aria-label="אופן תשלום" className={cell}>
                      {PAYMENT_METHODS.map((m) => (
                        <option key={m} value={m}>
                          {PAYMENT_LABEL[m]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-1.5">
                    <input type="number" value={r.rate} onChange={(e) => update(i, { rate: Number(e.target.value) })} aria-label="מחיר" className={cell + " w-20"} />
                  </td>
                  <td className="px-2 py-1.5">
                    {size ? (
                      <span className="flex flex-col gap-0.5">
                        <span className="flex items-center gap-1">
                          <input type="number" min={0} max={size} value={r.used} onChange={(e) => update(i, { used: Number(e.target.value) })} aria-label="נוצלו" className={cell + " w-16"} />
                          מתוך {size}
                        </span>
                        <label className="flex min-h-9 items-center gap-1.5 text-[12px]">
                          <input
                            type="checkbox"
                            checked={r.renewed}
                            onChange={(e) => update(i, { renewed: e.target.checked, used: e.target.checked ? 0 : r.used })}
                            className="size-4 accent-primary"
                          />
                          כרטיסייה חדשה נקנתה היום
                        </label>
                        {r.usedRaw && <span className="max-w-48 text-[11px] text-muted">בקובץ: {r.usedRaw}</span>}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-2 py-1.5 whitespace-nowrap">{r.weekday !== null ? `${DAYS[r.weekday]} ${r.time}` : <span className="text-muted">אין</span>}</td>
                  <td className="px-2 py-1.5 whitespace-nowrap">{r.weekday !== null ? fmt(r.start) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {missing.length > 0 && (
        <div className="flex flex-col gap-2 rounded-lg border border-line bg-sand p-3 text-sm">
          <strong>מטופלים שלך שלא מופיעים בקובץ: להעביר ללא פעילים?</strong>
          <span className="text-[13px] text-muted">הם ייעלמו מהרשימה ומהיומן, אבל התיק שלהם נשמר ואפשר להחזיר אותם.</span>
          <div className="flex flex-wrap gap-3">
            {missing.map((c) => (
              <label key={c.id} className="flex min-h-10 items-center gap-2">
                <input
                  type="checkbox"
                  checked={deactivate.includes(c.id)}
                  onChange={(e) => setDeactivate((d) => (e.target.checked ? [...d, c.id] : d.filter((x) => x !== c.id)))}
                  className="size-5 accent-primary"
                />
                {c.full_name}
              </label>
            ))}
          </div>
        </div>
      )}

      <div>
        <button
          type="button"
          disabled={pending || count === 0}
          onClick={() => start(async () => setResult(await importPilotAction(therapistId, rows, deactivate)))}
          className="min-h-12 rounded-lg bg-primary px-6 font-semibold text-white hover:bg-primary-dark disabled:opacity-60"
        >
          {pending ? "מייבא…" : `ייבוא ${count} מטופלים`}
        </button>
      </div>
    </div>
  );
}
