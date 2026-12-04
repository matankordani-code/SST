import Link from "next/link";
import type { Profile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { NO_ID, myTherapistId } from "@/lib/view";
import { Card } from "@/components/app-shell";
import { Th, Tile } from "@/components/my-clients";
import { PAYMENT_LABEL, formatShekel, type PaymentMethod } from "@/lib/clients";
import { StatusBadge } from "@/components/status-badge";
import { ReportButton } from "@/components/report-panel";
import { QuickMark } from "@/components/quick-mark";
import { CalendarBoard } from "@/components/calendar-board";
import { SESSION_SELECT, type CardUsage, type SessionRow } from "@/lib/sessions";
import { cardStatus } from "@/lib/cards";
import { addDays, dayKey, formatDate, formatDateTime, formatDay, israelToUtc, monthOf, addMonths, timeOf, weekStart } from "@/lib/time";

type SP = Record<string, string | string[] | undefined>;

// A therapist's own dashboard: month tiles, today and what needs doing, my
// calendar, my clients, then payments. The same board is the owner's
// "הקליניקה שלי" (he treats clients too), with the Excel import button.
// Only the therapist's own clients' money; the center's income is not here.
export async function TherapistDashboard({
  profile,
  sp,
  basePath,
  owner = false,
}: {
  profile: Profile;
  sp: SP;
  basePath: string;
  owner?: boolean;
}) {
  const instructor = profile.role === "surf_instructor";
  const word = instructor ? "שיעורים" : "טיפולים";
  // Session reports (summaries) are for therapists, not surf instructors.
  const reports = !instructor;
  const supabase = await createClient();
  const myId = (await myTherapistId(profile, supabase)) ?? NO_ID;

  const now = new Date();
  const nowMs = now.getTime();
  const today = dayKey(now);
  const week = weekStart(today);
  const month = monthOf(now);
  const iso = (day: string) => israelToUtc(day, "00:00").toISOString();

  const [{ data: weekData }, { data: pendingData }, { data: monthData }, { data: nextData }, { data: clientRows }] = await Promise.all([
    supabase.from("sessions").select(SESSION_SELECT).eq("therapist_id", myId).gte("starts_at", iso(week)).lt("starts_at", iso(addDays(week, 7))).order("starts_at"),
    // Past sessions still marked "planned" (last 60 days): waiting for a report.
    supabase
      .from("sessions")
      .select(SESSION_SELECT)
      .eq("therapist_id", myId)
      .eq("status", "planned")
      .gte("starts_at", iso(addDays(today, -60)))
      .lt("starts_at", now.toISOString())
      .order("starts_at"),
    supabase
      .from("sessions")
      .select("id")
      .eq("therapist_id", myId)
      .eq("status", "held")
      .gte("starts_at", iso(`${month}-01`))
      .lt("starts_at", iso(`${addMonths(month, 1)}-01`)),
    // The next sessions from now (for "today / next work day").
    supabase.from("sessions").select(SESSION_SELECT).eq("therapist_id", myId).gte("starts_at", iso(today)).lt("starts_at", iso(addDays(today, 15))).order("starts_at"),
    supabase.from("clients").select("id, full_name, payment_method").eq("therapist_id", myId).eq("is_active", true).order("full_name"),
  ]);

  const weekSessions = (weekData ?? []) as unknown as SessionRow[];
  const pending = (pendingData ?? []) as unknown as SessionRow[];
  const heldMonth = (monthData ?? []).length;
  const upcoming = ((nextData ?? []) as unknown as SessionRow[]).filter((s) => s.status === "planned" || dayKey(new Date(s.starts_at)) === today);
  const nextDay = upcoming.length ? dayKey(new Date(upcoming[0].starts_at)) : today;
  const dayList = upcoming.filter((s) => dayKey(new Date(s.starts_at)) === nextDay);
  const clients = (clientRows ?? []) as { id: string; full_name: string; payment_method: string }[];

  // Cards about to run out, and intake declarations not signed yet.
  const cardClientIds = clients.filter((c) => c.payment_method !== "single").map((c) => c.id);
  const allIds = clients.length ? clients.map((c) => c.id) : [NO_ID];
  const [{ data: cardsData }, { data: declData }, { data: payData }, { data: reqData }] = await Promise.all([
    cardClientIds.length ? supabase.from("punch_card_usage").select("*").in("client_id", cardClientIds) : Promise.resolve({ data: [] }),
    supabase.from("declarations").select("client_id, status").in("client_id", allIds),
    // My clients' payments (RLS: the treating therapist sees them).
    supabase
      .from("payments")
      .select("id, amount, kind, source, morning_document_number, paid_at, client:clients(full_name)")
      .in("client_id", allIds)
      .gte("paid_at", iso(addDays(today, -90)))
      .order("paid_at", { ascending: false }),
    supabase
      .from("payment_requests")
      .select("id, amount, kind, created_at, client_id, client:clients(full_name)")
      .in("client_id", allIds)
      .eq("status", "open")
      .order("created_at", { ascending: false }),
  ]);
  type Pay = { id: string; amount: number; kind: PaymentMethod; source: string; morning_document_number: string | null; paid_at: string; client: { full_name: string } | null };
  type Req = { id: string; amount: number; kind: PaymentMethod; created_at: string; client_id: string; client: { full_name: string } | null };
  const pays = (payData ?? []) as unknown as Pay[];
  const openReqs = (reqData ?? []) as unknown as Req[];
  const monthStartIso = iso(`${month}-01`);
  const paidMonth = pays.filter((p) => p.paid_at >= monthStartIso).reduce((n, p) => n + p.amount, 0);

  // Money in this month = every payment received this month for my clients
  // (payment link or recorded by hand: cash, Bit, card terminal) plus punch
  // cards recorded this month without a linked payment. Not the center's.
  const singleIds = clients.filter((c) => c.payment_method === "single").map((c) => c.id);
  const [{ data: manualCards }, { data: chargeData }, { data: singlePaid }] = await Promise.all([
    supabase
      .from("punch_cards")
      .select("amount_paid, paid_note")
      .in("client_id", allIds)
      .is("payment_id", null)
      .gte("purchased_on", `${month}-01`)
      .lt("purchased_on", `${addMonths(month, 1)}-01`),
    // Waiting for payment: per-session clients' held (or late-cancelled) sessions…
    supabase
      .from("sessions")
      .select("price")
      .in("client_id", singleIds.length ? singleIds : [NO_ID])
      .in("status", ["held", "cancelled_late"]),
    // …minus what they paid.
    supabase
      .from("payments")
      .select("amount")
      .in("client_id", singleIds.length ? singleIds : [NO_ID])
      .eq("kind", "single"),
  ]);
  const receivedMonth =
    paidMonth +
    ((manualCards ?? []) as { amount_paid: number; paid_note: string | null }[])
      .filter((k) => k.paid_note !== "ייבוא מהאקסל")
      .reduce((n, k) => n + k.amount_paid, 0);
  const billedSingles = ((chargeData ?? []) as { price: number }[]).reduce((n, s) => n + s.price, 0);
  const paidSingles = ((singlePaid ?? []) as { amount: number }[]).reduce((n, p) => n + p.amount, 0);
  const waiting = Math.max(0, billedSingles - paidSingles);

  const cards = (cardsData ?? []) as CardUsage[];
  const renew = clients
    .filter((c) => c.payment_method !== "single")
    .map((c) => ({ c, st: cardStatus(cards.filter((k) => k.client_id === c.id), today) }))
    .filter((x) => !x.st || x.st.renew);
  const decl = (declData ?? []) as { client_id: string; status: string }[];
  const unsigned = clients.filter((c) => decl.some((d) => d.client_id === c.id) && !decl.some((d) => d.client_id === c.id && d.status === "signed"));

  const weekHeld = weekSessions.filter((s) => s.status === "held").length;
  const weekPlanned = weekSessions.filter((s) => s.status === "planned").length;
  const todayCount = weekSessions.filter((s) => dayKey(new Date(s.starts_at)) === today && !s.status.startsWith("cancelled")).length;


  return (
    <>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-[repeat(auto-fit,minmax(160px,1fr))]">
        <Tile icon="clock" label="היום" value={String(todayCount)} sub={`${word} ב-${formatDay(today)}`} />
        <Tile icon="calendar" tone="sage" label="השבוע" value={String(weekHeld + weekPlanned)} sub={`${weekHeld} התקיימו · ${weekPlanned} מתוכננים`} />
        <Tile icon="check" tone="sand" label="התקיימו החודש" value={String(heldMonth)} sub={owner ? `${word} שלך · היעד: 8–12 בשבוע` : word} />
        <Tile
          icon="alert"
          label="ממתינים לדיווח"
          value={String(pending.length)}
          sub={pending.length ? `${word} שעברו ועוד לא סומן אם התקיימו` : `כל ה${word} שעברו סומנו`}
          alert={pending.length > 0}
        />
        <Tile icon="money" tone="sage" label="הכנסות החודש" value={formatShekel(receivedMonth)} sub="מה ששולם החודש בפועל, מהמטופלים שלך" />
        <Tile
          icon="card"
          label="ממתין לתשלום"
          value={formatShekel(waiting)}
          sub={waiting ? "מפגשים בודדים שהתקיימו ועוד לא שולמו" : "אין מפגשים שמחכים לתשלום"}
          alert={waiting > 0}
        />
      </div>

      <Card
        title={nextDay === today ? "היום שלי" : `יום העבודה הבא · ${formatDay(nextDay)}`}
        actions={
          <Link href="/today" className="text-sm text-primary underline">
            פירוט מלא
          </Link>
        }
      >
        {dayList.length === 0 ? (
          <p className="text-muted">אין {word} בשבועיים הקרובים.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-[#EDE4D3]">
            {dayList.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="font-bold tabular-nums" dir="ltr">
                  {timeOf(new Date(s.starts_at))}
                </span>
                <Link href={`/sessions/${s.id}`} className="font-semibold text-primary underline">
                  {s.client?.full_name}
                </Link>
                <StatusBadge status={s.status} />
                {!s.status.startsWith("cancelled") && new Date(s.starts_at).getTime() <= nowMs + 3600_000 && (
                  <span className="flex flex-wrap items-center gap-1.5 sm:ms-auto">
                    {s.status === "planned" && <QuickMark sessionId={s.id} />}
                    {reports && <ReportButton sessionId={s.id} label={s.status === "held" ? "סיכום / עריכה" : "סיכום"} />}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>


      {/* My own calendar: only my sessions and clients. */}
      <CalendarBoard profile={profile} sp={sp} basePath={basePath} defaultFilter="mine" title={owner ? "הלו״ז שלי" : "יומן"} />

      <Card title="דורש טיפול">
        {pending.length > 0 && reports && (
          <p className="text-[13px] text-muted">
            <strong className="text-alert-ink">לדווח</strong> = טיפול שהמועד שלו עבר, ועוד לא סומן אם התקיים. לוחצים &quot;✓ התקיים&quot; או
            &quot;בוטל&quot; (ביטול מאוחר מחויב). &quot;סיכום&quot; = לכתוב בקצרה מה עשיתם, עכשיו או אחר כך. הסימון קובע את החיוב של
            המטופל, את ניצול הכרטיסייה ואת ההתחשבנות החודשית שלך.
          </p>
        )}
        {pending.length === 0 && renew.length === 0 && unsigned.length === 0 ? (
          <p className="text-muted">אין כרגע משהו פתוח.</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {pending.map((s) => (
              <li key={s.id} className="flex flex-col gap-2 border-b border-[#EDE4D3] pb-2 sm:flex-row sm:flex-wrap sm:items-center">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-[#FBEBDD] px-2 py-0.5 text-[12px] text-[#7A3A0E]">לדווח</span>
                  <Link href={`/sessions/${s.id}`} className="text-primary underline">
                    {s.client?.full_name} · {formatDateTime(s.starts_at)}
                  </Link>
                </span>
                <span className="flex flex-wrap items-center gap-1.5 sm:ms-auto">
                  <QuickMark sessionId={s.id} />
                  {reports && <ReportButton sessionId={s.id} label="סיכום" />}
                </span>
              </li>
            ))}
            {renew.map(({ c, st }) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-[#FBF1DD] px-2 py-0.5 text-[12px] text-[#6B4A12]">כרטיסייה</span>
                <Link href={`/clients/${c.id}`} className="text-primary underline">
                  {c.full_name}
                </Link>
                <span className="text-muted">{st ? (st.remaining === 0 ? "נגמרה" : "נשאר מפגש אחד") : "אין כרטיסייה רשומה"}</span>
              </li>
            ))}
            {unsigned.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-[#E3F0F4] px-2 py-0.5 text-[12px] text-[#15505F]">הצהרה</span>
                <Link href={`/clients/${c.id}`} className="text-primary underline">
                  {c.full_name}
                </Link>
                <span className="text-muted">עוד לא חתם/ה</span>
              </li>
            ))}
          </ul>
        )}
      </Card>


      <Card
        title={instructor ? "התלמידים שלי" : "המטופלים שלי"}
        actions={
          <Link href="/clients" className="flex min-h-11 items-center rounded-lg bg-primary px-4 font-semibold text-white hover:bg-primary-dark">
            לרשימה המלאה
          </Link>
        }
      >
        <p className="text-sm text-muted">
          {clients.length} פעילים. ברשימה: חיפוש, סינון, טיפול קבוע וטיפול הבא, וואטסאפ, כרטיסייה ותשלום.
        </p>
      </Card>

      <Card title="תשלומים">
        <p className="text-[13px] text-muted">
          <strong>לינק תשלום</strong> הוא קישור לתשלום באשראי שנשלח למטופל במייל. שולחים אותו מהכרטיס של המטופל ברשימה למעלה (&quot;בקשת
          תשלום&quot; או &quot;הצעת חידוש&quot;). כשהמטופל משלם, Morning מוציא קבלה, והתשלום נרשם כאן לבד. תשלום במזומן או בביט רושמים
          בדף המטופל.
        </p>
        {openReqs.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold">לינקים שנשלחו ועוד לא שולמו · {openReqs.length}</span>
            <ul className="flex flex-col gap-1.5 text-sm">
              {openReqs.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2">
                  <Link href={`/clients/${r.client_id}`} className="text-primary underline">
                    {r.client?.full_name}
                  </Link>
                  <span>
                    {PAYMENT_LABEL[r.kind]} · {formatShekel(r.amount)}
                  </span>
                  <span className="text-muted">נשלח {formatDateTime(r.created_at)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {openReqs.length === 0 && <p className="text-sm text-muted">אין לינקי תשלום שמחכים לתשלום.</p>}
        {pays.length > 0 && <span className="text-[13px] font-semibold">תשלומים אחרונים</span>}
        {pays.length > 0 && (
          <ul className="flex flex-col divide-y divide-[#EDE4D3] text-sm md:hidden">
            {pays.slice(0, 12).map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="block font-semibold">{p.client?.full_name}</span>
                  <span className="block text-[12px] text-muted">
                    {formatDate(dayKey(new Date(p.paid_at)))} · {PAYMENT_LABEL[p.kind]} · {p.source === "manual" ? "נרשם ידנית" : "לינק תשלום"}
                  </span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums">{formatShekel(p.amount)}</span>
              </li>
            ))}
          </ul>
        )}
        {pays.length > 0 && (
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[560px] border-collapse text-sm">
              <thead>
                <tr className="text-right text-[13px] text-muted">
                  <Th>תאריך</Th>
                  <Th>מטופל</Th>
                  <Th>סוג</Th>
                  <Th>סכום</Th>
                  <Th>אופן</Th>
                  <Th>קבלה</Th>
                </tr>
              </thead>
              <tbody>
                {pays.slice(0, 12).map((p) => (
                  <tr key={p.id} className="border-b border-[#EDE4D3]">
                    <td className="px-2 py-2">{formatDate(dayKey(new Date(p.paid_at)))}</td>
                    <td className="px-2 py-2">{p.client?.full_name}</td>
                    <td className="px-2 py-2">{PAYMENT_LABEL[p.kind]}</td>
                    <td className="px-2 py-2 tabular-nums">{formatShekel(p.amount)}</td>
                    <td className="px-2 py-2">{p.source === "manual" ? "נרשם ידנית" : "לינק תשלום"}</td>
                    <td className="px-2 py-2 tabular-nums">{p.morning_document_number ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

    </>
  );
}
