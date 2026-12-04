export const BUSINESS_STATUS_LABEL = {
  exempt: "עוסק פטור",
  licensed: "עוסק מורשה",
  company: "חברה",
  nonprofit: "עמותה",
} as const;

// Therapist tiers: a fixed amount per held session goes to the therapist, the
// rest of the session price stays with the center (the difference shown for a
// 350 ₪ session). A therapist can move up a tier: 190 → 220 → 260.
export const SPLIT_LABEL = {
  split_190: "190 ₪ למטפל · 160 ₪ למרכז",
  split_220: "220 ₪ למטפל · 130 ₪ למרכז",
  split_260_90: "260 ₪ למטפל · 90 ₪ למרכז",
  full: "100% למטפל",
  per_lesson: "מדריך גלישה: סכום קבוע לשיעור",
} as const;

// Per held session: how much goes to the therapist (the center keeps the rest).
export const SPLIT_SHARE: Partial<Record<string, number>> = { split_190: 190, split_220: 220, split_260_90: 260 };

export type SplitStep = { therapist_id: string; split: string; from_date: string };

// The tier in force on a day ("YYYY-MM-DD"), from the therapist's history.
export function splitOn(history: SplitStep[], therapistId: string, fallback: string | undefined, day: string): string | undefined {
  let best: SplitStep | undefined;
  for (const h of history) if (h.therapist_id === therapistId && h.from_date <= day && (!best || h.from_date > best.from_date)) best = h;
  return best?.split ?? fallback;
}

export function therapistShare(split: string | undefined, price: number, perLesson?: number | null): number {
  if (split === "full") return price;
  if (split === "per_lesson") return Math.min(perLesson ?? 100, price);
  return Math.min(SPLIT_SHARE[split ?? ""] ?? 260, price);
}

export type BusinessStatus = keyof typeof BUSINESS_STATUS_LABEL;
export type Split = keyof typeof SPLIT_LABEL;

// Surf lesson price, VAT included (spec).
export const SURF_LESSON_PRICE = 280;
