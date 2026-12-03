import Link from "next/link";
import type { Profile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { NO_ID, myTherapistId } from "@/lib/view";
import { Card } from "@/components/app-shell";
import { SESSION_SELECT, type SessionRow } from "@/lib/sessions";
import type { Training } from "@/lib/club";
import { addDays, addMonths, dayKey, formatDate, formatMonth, israelToUtc, isDayKey, timeOf, weekStart } from "@/lib/time";
import { CLIENT_EMAILS_PAUSED } from "@/lib/email";
import { CalendarView, type CalEvent, type CalView } from "@/components/calendar-view";

type SP = Record<string, string | string[] | undefined>;

// Colors per therapist on the whole-center calendar (deep sea, ocean, sand…).
// All dark enough for white text.
const THERAPIST_COLORS = ["#2F5D73", "#2F7B96", "#7D6243", "#A8532E", "#2F7457", "#6A5A8C"];

// A Google-Calendar-like board (day / week / month) with booking, moving and
// removing sessions. Used on the owner's and the therapist's dashboards and on
// /calendar. The owner sees the whole center (or one therapist, or only his
// own clients) plus community trainings; a therapist sees only their own.
// URL: cv = day|week|month, cd = a day in range, ct = all|mine|<therapist id>.
export async function CalendarBoard({
  profile,
  sp,
  basePath,
  defaultFilter = "all",
  title = "יומן",
}: {
  profile: Profile;
  sp: SP;
  basePath: string;
  // "הקליניקה שלי" opens on the owner's own clients.
  defaultFilter?: "all" | "mine";
  title?: string;
}) {
  const supabase = await createClient();
  const wholeCenter = profile.perms.calendar === 2;
  const showTrainings = wholeCenter && profile.perms.club >= 1;

  const today = dayKey(new Date());
  const view: CalView = sp.cv === "day" || sp.cv === "month" ? sp.cv : "week";
  // ?week= is kept for older links into /calendar.
  const anchor = isDayKey(sp.cd) ? sp.cd : isDayKey(sp.week) ? sp.week : today;
  const filter = wholeCenter ? (typeof sp.ct === "string" && sp.ct ? sp.ct : defaultFilter) : "mine";

  // The days on screen.
  let from: string;
  let days: number;
  if (view === "day") {
    from = anchor;
    days = 1;
  } else if (view === "week") {
    from = weekStart(anchor);
    days = 7;
  } else {
    const first = `${anchor.slice(0, 7)}-01`;
    from = weekStart(first);
    const last = addDays(`${addMonths(anchor.slice(0, 7), 1)}-01`, -1);
    days = Math.round((Date.parse(addDays(weekStart(last), 7)) - Date.parse(from)) / 86_400_000);
  }
  const to = addDays(from, days);

  const myId = await myTherapistId(profile, supabase);
  let query = supabase
    .from("sessions")
    .select(SESSION_SELECT)
    .gte("starts_at", israelToUtc(from, "00:00").toISOString())
    .lt("starts_at", israelToUtc(to, "00:00").toISOString())
    .order("starts_at");
  if (filter === "mine") query = query.eq("therapist_id", myId ?? NO_ID);
  else if (filter !== "all") query = query.eq("therapist_id", filter);

  let clientsQuery = supabase
    .from("clients")
    .select("id, full_name, therapist_id, phone, payer:payers(full_name, phone)")
    .eq("is_active", true).order("full_name");
  if (filter === "mine") clientsQuery = clientsQuery.eq("therapist_id", myId ?? NO_ID);
  else if (filter !== "all") clientsQuery = clientsQuery.eq("therapist_id", filter);

  const [{ data: sessionRows }, { data: clientRows }, { data: therapistRows }, { data: trainingRows }] = await Promise.all([
    query,
    clientsQuery,
    wholeCenter
      ? supabase.from("therapists").select("id, display_name").eq("is_active", true).order("display_name")
      : Promise.resolve({ data: [] as { id: string; display_name: string }[] }),
    showTrainings && filter === "all"
      ? supabase.from("trainings").select("*").eq("is_active", true)
      : Promise.resolve({ data: [] as Training[] }),
  ]);

  // Where sessions take place (owner's settings): goes into the WhatsApp reminder.
  const { data: locRow } = await supabase.from("app_settings").select("value").eq("key", "session_location").maybeSingle();
  const location = typeof locRow?.value === "string" ? locRow.value.trim() : "";

  const therapists = (therapistRows ?? []) as { id: string; display_name: string }[];
  const colorOf = new Map(therapists.map((t, i) => [t.id, THERAPIST_COLORS[i % THERAPIST_COLORS.length]]));
  const therapistName = new Map(therapists.map((t) => [t.id, t.display_name]));
  const now = new Date().getTime();

  // Who to send a WhatsApp reminder to: the paying parent, else the client.
  type ClientRowLite = { id: string; full_name: string; therapist_id: string; phone: string | null; payer: { full_name: string; phone: string | null } | null };
  const clientList = (clientRows ?? []) as unknown as ClientRowLite[];
  const contact = new Map(
    clientList.map((c) => [c.id, { phone: (c.payer ? c.payer.phone : c.phone) ?? "", to: (c.payer ? c.payer.full_name : c.full_name) ?? "" }]),
  );

  const events: CalEvent[] = ((sessionRows ?? []) as unknown as SessionRow[]).map((s) => ({
    kind: "session",
    id: s.id,
    day: dayKey(new Date(s.starts_at)),
    time: timeOf(new Date(s.starts_at)),
    duration: s.duration_min || 60,
    title: s.client?.full_name ?? "",
    sub: filter === "all" ? (s.therapist?.display_name ?? "") : "",
    status: s.status,
    past: new Date(s.starts_at).getTime() < now,
    color: filter === "all" ? (colorOf.get(s.therapist_id) ?? "#2F5D73") : "#2F5D73",
    series: !!s.series_id,
    wa: {
      phone: contact.get(s.client_id)?.phone ?? "",
      to: contact.get(s.client_id)?.to ?? "",
      therapist: s.therapist?.display_name ?? "",
    },
  }));

  // Community trainings repeat weekly: one block per matching weekday on screen.
  for (const t of (trainingRows ?? []) as Training[]) {
    for (let i = 0; i < days; i++) {
      const d = addDays(from, i);
      if (new Date(`${d}T12:00:00Z`).getUTCDay() !== t.weekday) continue;
      events.push({
        kind: "training",
        id: `${t.id}:${d}`,
        day: d,
        time: t.start_time.slice(0, 5),
        duration: t.duration_min || 60,
        title: t.name,
        sub: t.coach ?? "",
        capacity: t.capacity,
        past: Date.parse(israelToUtc(d, t.start_time.slice(0, 5)).toISOString()) < now,
        color: "#CCB89E",
      });
    }
  }

  const clients = clientList.map((c) => ({
    id: c.id,
    label: wholeCenter && filter === "all" ? `${c.full_name} · ${therapistName.get(c.therapist_id) ?? ""}` : c.full_name,
  }));

  // Calendar links (the page's other params are not used with the calendar).
  const href = (patch: Partial<Record<"cv" | "cd" | "ct", string>>) => {
    const p = new URLSearchParams();
    const next = { cv: view, cd: anchor, ct: wholeCenter ? filter : "", ...patch };
    if (next.cv !== "week") p.set("cv", next.cv);
    if (next.cd !== today) p.set("cd", next.cd);
    if (next.ct && next.ct !== defaultFilter) p.set("ct", next.ct);
    const q = p.toString();
    return `${basePath}${q ? `?${q}` : ""}#calendar`;
  };
  const step = view === "day" ? 1 : view === "week" ? 7 : 0;
  const prev = step ? addDays(anchor, -step) : `${addMonths(anchor.slice(0, 7), -1)}-01`;
  const next = step ? addDays(anchor, step) : `${addMonths(anchor.slice(0, 7), 1)}-01`;

  const range =
    view === "month"
      ? formatMonth(anchor.slice(0, 7))
      : view === "week"
        ? `${formatDate(from).slice(0, -5)}–${formatDate(addDays(from, 6))}`
        : formatDate(anchor);

  const btn = "flex min-h-10 items-center justify-center rounded-lg border border-field bg-white px-3 text-sm hover:bg-sand";
  const seg = (on: boolean) =>
    "flex min-h-9 flex-1 items-center justify-center rounded-md px-3 text-sm " + (on ? "bg-primary font-semibold text-white" : "text-ink hover:bg-white");

  return (
    <div id="calendar" className="scroll-mt-4">
      <Card title={`${title} · ${range}`}>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="flex gap-1 rounded-lg bg-sand p-1" role="group" aria-label="תצוגה">
            <Link scroll={false} href={href({ cv: "day" })} className={seg(view === "day")} aria-current={view === "day" ? "true" : undefined}>
              יום
            </Link>
            <Link scroll={false} href={href({ cv: "week" })} className={seg(view === "week")} aria-current={view === "week" ? "true" : undefined}>
              שבוע
            </Link>
            <Link scroll={false} href={href({ cv: "month" })} className={seg(view === "month")} aria-current={view === "month" ? "true" : undefined}>
              חודש
            </Link>
          </div>
          <div className="flex gap-2">
            <Link scroll={false} href={href({ cd: prev })} className={btn} aria-label="הקודם">
              →
            </Link>
            <Link scroll={false} href={href({ cd: today })} className={btn + " flex-1 sm:flex-none"}>
              היום
            </Link>
            <Link scroll={false} href={href({ cd: next })} className={btn} aria-label="הבא">
              ←
            </Link>
          </div>
          {wholeCenter && (
            <div className="flex flex-wrap gap-1.5 sm:ms-auto" role="group" aria-label="של מי">
              {[
                { id: "all", label: "כל המרכז" },
                ...(myId ? [{ id: "mine", label: "המטופלים שלי" }] : []),
                ...therapists.filter((t) => t.id !== myId).map((t) => ({ id: t.id, label: t.display_name })),
              ].map((o) => (
                <Link
                  key={o.id}
                  scroll={false}
                  href={href({ ct: o.id })}
                  aria-current={filter === o.id ? "true" : undefined}
                  className={
                    "flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] " +
                    (filter === o.id ? "border-primary bg-primary text-white" : "border-line bg-white text-ink hover:bg-sand")
                  }
                >
                  {o.id !== "all" && o.id !== "mine" && (
                    <i className="size-2.5 rounded-full" style={{ background: colorOf.get(o.id) }} aria-hidden="true" />
                  )}
                  {o.label}
                </Link>
              ))}
            </div>
          )}
        </div>

        <CalendarView
          key={`${view}|${from}|${events.map((e) => e.id + e.day + e.time + (e.status ?? "")).join("|")}`}
          view={view}
          from={from}
          days={days}
          month={anchor.slice(0, 7)}
          today={today}
          events={events}
          clients={clients}
          mailOn={!CLIENT_EMAILS_PAUSED}
          location={location}
          dayHref={Object.fromEntries(Array.from({ length: days }, (_, i) => addDays(from, i)).map((d) => [d, href({ cv: "day", cd: d })]))}
        />
      </Card>
    </div>
  );
}
