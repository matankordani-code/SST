// Parses the pilot template ("SST - רשימת מטופלים לפיילוט.xlsx", sheet
// "מטופלים"): one row per client, with phone, payment, current punch card and
// the weekly slot. Runs in the browser; nothing is saved until the owner confirms.

import type { PaymentMethod } from "@/lib/clients";

export type PilotRow = {
  include: boolean;
  name: string;
  age: number | null;
  payer: string; // "" = pays for themself
  phone: string; // "054-1234567"
  email: string;
  method: PaymentMethod;
  rate: number;
  used: number; // sessions used on the current card
  renewed: boolean; // a new card was bought today (counts as this month's income)
  weekday: number | null; // 0 = Sunday … 5 = Friday
  time: string; // "HH:MM" ("" = no weekly slot)
  duration: number;
  start: string; // "YYYY-MM-DD"
  note: string;
  usedRaw: string; // what was written, for the preview
};

type Cell = string | number | boolean | Date | null | undefined;

const DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי"];
// Excel copies of WhatsApp numbers carry invisible direction marks.
const clean = (c: Cell) => (c == null ? "" : String(c)).replace(/[‎‏⁦-⁩‪-‮]/g, "").trim();

export function normalizePhone(v: string): string {
  const d = v.replace(/[^\d+]/g, "").replace(/^\+/, "");
  const local = d.startsWith("972") ? `0${d.slice(3)}` : d;
  return /^0\d{9}$/.test(local) ? `${local.slice(0, 3)}-${local.slice(3)}` : local;
}

function method(v: string): PaymentMethod {
  if (/10/.test(v)) return "card10";
  if (/4/.test(v)) return "card4";
  return "single";
}

// "6-10 נכון ל2.12" → 6; "הסתיימה…" → the whole card; a number → that number.
export function parseUsed(v: string, size: number): number {
  if (/הסתיימ|נגמר/.test(v)) return size;
  const m = v.match(/(\d{1,2})\s*-\s*(\d{1,2})/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    // "6-10" or "10-6": the smaller one is what was used
    return Math.min(size, b === size ? a : a === size ? b : Math.min(a, b));
  }
  const n = v.match(/^\d{1,2}$/);
  return n ? Math.min(size, Number(n[0])) : 0;
}

function time(c: Cell): string {
  if (c instanceof Date) return `${String(c.getUTCHours()).padStart(2, "0")}:${String(c.getUTCMinutes()).padStart(2, "0")}`;
  if (typeof c === "number" && c < 1) {
    const m = Math.round(c * 24 * 60);
    return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  }
  const m = clean(c).match(/^(\d{1,2})[:.](\d{2})/);
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : "";
}

function date(c: Cell, today: string): string {
  if (c instanceof Date) return c.toISOString().slice(0, 10);
  const m = clean(c).match(/^(\d{1,2})[./](\d{1,2})[./](\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  return today; // empty or "מהיום"
}

export function isPilotSheet(data: Cell[][]): boolean {
  return data.slice(0, 3).some((r) => r.some((c) => clean(c).startsWith("שם המטופל")));
}

export function parsePilotSheet(data: Cell[][], today: string): { rows: PilotRow[]; error?: string } {
  const h = data.findIndex((r) => r.some((c) => clean(c).startsWith("שם המטופל")));
  if (h < 0) return { rows: [], error: "לא נמצאה עמודת \"שם המטופל\"." };
  const header = data[h].map(clean);
  const col = (...keys: string[]) => header.findIndex((x) => keys.some((k) => x.includes(k)));
  const c = {
    name: col("שם המטופל"),
    age: col("גיל"),
    payer: col("ההורה", "המשלם"),
    phone: col("טלפון"),
    email: col("מייל"),
    method: col("אופן תשלום"),
    rate: col("מחיר"),
    used: col("נוצלו"),
    day: col("יום טיפול"),
    time: header.findIndex((x) => x === "שעה" || x.startsWith("שעה")),
    duration: col("משך"),
    start: col("להתחיל"),
    note: col("הערות"),
  };
  const get = (r: Cell[], i: number) => (i >= 0 ? r[i] : undefined);

  const rows: PilotRow[] = [];
  for (const r of data.slice(h + 1)) {
    const name = clean(get(r, c.name));
    // Skip the hint row, the examples and empty lines.
    if (!name || name.startsWith("דוגמה") || name === "שם פרטי ומשפחה") continue;
    const m = method(clean(get(r, c.method)));
    const size = m === "card4" ? 4 : m === "card10" ? 10 : 0;
    const usedRaw = clean(get(r, c.used));
    const dayText = clean(get(r, c.day));
    const weekday = DAYS.findIndex((d) => dayText === d || dayText === `יום ${d}`);
    const t = time(get(r, c.time));
    const age = Number(clean(get(r, c.age)));
    const rate = Number(clean(get(r, c.rate)));
    const duration = Number(clean(get(r, c.duration)));
    rows.push({
      include: true,
      name,
      age: Number.isFinite(age) && age > 0 ? Math.floor(age) : null,
      payer: clean(get(r, c.payer)),
      phone: normalizePhone(clean(get(r, c.phone))),
      email: clean(get(r, c.email)).toLowerCase(),
      method: m,
      rate: Number.isInteger(rate) && rate > 0 ? rate : 350,
      used: size ? parseUsed(usedRaw, size) : 0,
      renewed: false,
      weekday: weekday >= 0 && t ? weekday : null,
      time: weekday >= 0 ? t : "",
      duration: Number.isInteger(duration) && duration >= 15 ? duration : 60,
      start: date(get(r, c.start), today),
      note: clean(get(r, c.note)),
      usedRaw,
    });
  }
  return { rows };
}
