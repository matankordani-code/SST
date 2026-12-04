import { Suspense } from "react";
import { requirePerm } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { AppShell, Card } from "@/components/app-shell";
import { Loading } from "@/components/loading";
import { Field, inputClass } from "@/components/field";
import { BUSINESS_STATUS_LABEL, SPLIT_LABEL, splitOn, therapistShare, type BusinessStatus, type Split, type SplitStep } from "@/lib/therapists";
import { formatShekel } from "@/lib/clients";
import { addMonths, dayKey, formatDate, israelToUtc, monthOf } from "@/lib/time";
import { updateTherapistAction } from "./actions";
import { AddTherapistForm } from "./add-therapist-form";

export default function TherapistsPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Content />
    </Suspense>
  );
}

type Row = {
  id: string;
  display_name: string;
  business_status: BusinessStatus;
  split: Split;
  is_active: boolean;
  per_lesson_pay: number | null;
  profile: { email: string | null } | null;
};

async function Content() {
  const profile = await requirePerm("staff", 2);
  const supabase = await createClient();
  const now = new Date();
  const today = dayKey(now);
  const month = monthOf(now);
  const lastMonth = addMonths(month, -1);
  const [{ data }, { data: invites }, { data: historyData }, { data: clientRows }, { data: heldRows }, { data: settleRows }] = await Promise.all([
    supabase
      .from("therapists")
      .select("id, display_name, business_status, split, is_active, per_lesson_pay, profile:profiles(email)")
      .order("display_name"),
    supabase.from("invites").select("email, therapist_id"),
    // Before migration 0026 this table is missing: the page just shows no history.
    supabase.from("therapist_split_history").select("therapist_id, split, from_date").order("from_date"),
    supabase.from("clients").select("therapist_id").eq("is_active", true),
    supabase
      .from("sessions")
      .select("therapist_id, starts_at, price")
      .eq("status", "held")
      .gte("starts_at", israelToUtc(`${month}-01`, "00:00").toISOString())
      .lt("starts_at", israelToUtc(`${addMonths(month, 1)}-01`, "00:00").toISOString()),
    supabase.from("settlements").select("therapist_id, status").eq("month", `${lastMonth}-01`),
  ]);
  const rows = (data ?? []) as unknown as Row[];
  const inviteBy = new Map((invites ?? []).map((i) => [i.therapist_id, i.email]));
  const history = (historyData ?? []) as SplitStep[];
  const clientCount = (id: string) => (clientRows ?? []).filter((c) => c.therapist_id === id).length;
  const held = (heldRows ?? []) as { therapist_id: string; starts_at: string; price: number }[];
  const SETTLE: Record<string, string> = { open: "פתוח", approved: "אושר, ממתין לחשבונית", invoiced: "חשבונית הועלתה", closed: "נסגר" };
  const SHORT: Record<string, string> = { split_190: "190", split_220: "220", split_260_90: "260", full: "100%", per_lesson: "לשיעור" };

  return (
    <AppShell profile={profile} active="/owner/therapists">
      <Card title="מטפלים">
        <ul className="flex flex-col gap-3">
          {rows.map((t) => {
            const email = t.profile?.email ?? inviteBy.get(t.id) ?? null;
            const pending = !t.profile && inviteBy.has(t.id);
            return (
              <li key={t.id} className="flex flex-col gap-3 rounded-lg border border-[#EDE4D3] p-3">
                <Summary
                  clients={clientCount(t.id)}
                  sessions={held.filter((s) => s.therapist_id === t.id).length}
                  owed={held
                    .filter((s) => s.therapist_id === t.id)
                    .reduce((n, s) => n + therapistShare(splitOn(history, t.id, t.split, dayKey(new Date(s.starts_at))), s.price, t.per_lesson_pay), 0)}
                  settle={(settleRows ?? []).find((x) => x.therapist_id === t.id)?.status}
                  settleLabel={SETTLE}
                />
                <form action={updateTherapistAction.bind(null, t.id)} className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-[15px]">{t.display_name}</strong>
                    {email && (
                      <bdi dir="ltr" className="text-[13px] text-muted">
                        {email}
                      </bdi>
                    )}
                    {pending && (
                      <span className="rounded-md bg-[#FBF3E4] px-2 py-0.5 text-[13px] text-[#6B4A12]">
                        ממתין לכניסה ראשונה
                      </span>
                    )}
                    {!t.is_active && (
                      <span className="rounded-md bg-[#EDE4D3] px-2 py-0.5 text-[13px] text-[#4A555A]">לא פעיל</span>
                    )}
                  </div>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] items-end gap-3">
                    <Field label="שם">
                      <input name="display_name" defaultValue={t.display_name} className={inputClass} />
                    </Field>
                    <Field label="סטטוס עוסק">
                      <select name="business_status" defaultValue={t.business_status} className={inputClass + " bg-white"}>
                        {Object.entries(BUSINESS_STATUS_LABEL).map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="חלוקה (מדרגה)">
                      <select name="split" defaultValue={splitOn(history, t.id, t.split, today) ?? t.split} className={inputClass + " bg-white"}>
                        {Object.entries(SPLIT_LABEL).map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </Field>
                    {t.split !== "per_lesson" && (
                      <Field label="מדרגה חדשה חלה מתאריך">
                        <input name="split_from" type="date" defaultValue={`${month}-01`} className={inputClass} />
                      </Field>
                    )}
                    {t.split === "per_lesson" && (
                      <Field label="לשיעור (₪)">
                        <input name="per_lesson_pay" type="number" min={0} defaultValue={t.per_lesson_pay ?? 100} className={inputClass} />
                      </Field>
                    )}
                    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                      <input type="checkbox" name="is_active" defaultChecked={t.is_active} className="size-5 accent-primary" />
                      פעיל
                    </label>
                    <div>
                      <button type="submit" className="min-h-11 rounded-lg border border-primary bg-white px-4 text-sm text-primary">
                        שמירה
                      </button>
                    </div>
                  </div>
                  {history.some((h) => h.therapist_id === t.id) && (
                    <p className="text-[13px] text-muted">
                      מדרגות:{" "}
                      {history
                        .filter((h) => h.therapist_id === t.id)
                        .map((h) =>
                          h.from_date <= "2000-01-02"
                            ? `${SHORT[h.split] ?? h.split} בהתחלה`
                            : `${SHORT[h.split] ?? h.split} מ-${formatDate(h.from_date)}${h.from_date > today ? " (עתידי)" : ""}`,
                        )
                        .join(" · ")}
                    </p>
                  )}
                </form>
              </li>
            );
          })}
        </ul>
      </Card>

      <AddTherapistForm />
    </AppShell>
  );
}

// One line per therapist: clients, sessions this month, what they are owed
// this month (by the tier on each session's date) and last month's settlement.
function Summary({
  clients,
  sessions,
  owed,
  settle,
  settleLabel,
}: {
  clients: number;
  sessions: number;
  owed: number;
  settle?: string;
  settleLabel: Record<string, string>;
}) {
  const item = "flex flex-col rounded-lg bg-sand px-3 py-2";
  return (
    <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
      <span className={item}>
        <span className="text-[12px] text-muted">מטופלים פעילים</span>
        <strong className="tabular-nums">{clients}</strong>
      </span>
      <span className={item}>
        <span className="text-[12px] text-muted">טיפולים החודש</span>
        <strong className="tabular-nums">{sessions}</strong>
      </span>
      <span className={item}>
        <span className="text-[12px] text-muted">מגיע למטפל החודש</span>
        <strong className="tabular-nums">{formatShekel(owed)}</strong>
      </span>
      <span className={item}>
        <span className="text-[12px] text-muted">התחשבנות חודש שעבר</span>
        <strong>{settle ? (settleLabel[settle] ?? settle) : "עוד לא נפתחה"}</strong>
      </span>
    </div>
  );
}
