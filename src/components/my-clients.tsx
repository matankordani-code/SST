import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import type { Profile } from "@/lib/auth";
import { myTherapistId } from "@/lib/view";
import { CLIENT_SELECT, PAYMENT_LABEL, formatShekel, type ClientRow } from "@/lib/clients";
import { cardStatus } from "@/lib/cards";
import type { CardUsage } from "@/lib/sessions";
import { addDays, addMonths, dayKey, formatDate, israelToUtc, monthOf, timeOf, weekStart } from "@/lib/time";
import { setClientActiveAction } from "@/app/clients/actions";
import { Card } from "@/components/app-shell";
import { SendLinkButton } from "@/components/send-link-button";
import { ReportButton } from "@/components/report-panel";
import { ContactEditor } from "@/components/contact-editor";
import { Tile } from "@/components/stat-tile";
import { ClientFilter, FilterItem, NoMatch, type ClientTag } from "@/components/client-filter";
export { Tile };

type Charge = { client_id: string; starts_at: string; status: string; price: number };

// "הקליניקה שלי" / the therapist's clients, as in the prototype: like the
// payments spreadsheet, but filled by every report and payment.
//   balance (per-session clients) = held + late-cancelled sessions − payments.
// The treating therapist tracks their own clients' payments here (rates,
// balances, payment links). Center-wide income stays behind the income permission.
export async function MyClients({
  profile,
  showImport = false,
  tiles = true,
  showInactive = false,
  children,
}: {
  profile: Profile;
  showImport?: boolean;
  // The therapist dashboard has its own tiles.
  tiles?: boolean;
  // The clients page also lists clients who are not active, to bring back.
  showInactive?: boolean;
  // Shown between the month tiles and the clients list ("הקליניקה שלי": the calendar).
  children?: React.ReactNode;
}) {
  const money = profile.perms.clients >= 1;
  const supabase = await createClient();
  const myId = await myTherapistId(profile, supabase);

  if (!myId) {
    return (
      <Card title="המטופלים שלי">
        <p className="text-muted">המשתמש שלך עוד לא מוגדר כמטפל במערכת. פנה למתניה כדי שיגדיר אותו.</p>
      </Card>
    );
  }

  const { data } = await supabase.from("clients").select(CLIENT_SELECT).eq("therapist_id", myId).eq("is_active", true).order("full_name");
  const clients = (data ?? []) as unknown as ClientRow[];
  const ids = clients.length ? clients.map((c) => c.id) : ["00000000-0000-0000-0000-000000000000"];

  const now = new Date();
  const today = dayKey(now);
  const month = monthOf(now);
  const monthStart = israelToUtc(`${month}-01`, "00:00").toISOString();
  const monthEnd = israelToUtc(`${addMonths(month, 1)}-01`, "00:00").toISOString();
  const thisWeek = weekStart(today);
  const weekStartIso = israelToUtc(thisWeek, "00:00").toISOString();
  const weekEndIso = israelToUtc(addDays(thisWeek, 7), "00:00").toISOString();

  const reports = profile.role !== "surf_instructor";
  const [{ data: chargeData }, { data: payData }, { data: cardsData }, { data: reqData }, { data: lastData }, { data: invoiceData }] = await Promise.all([
    supabase.from("sessions").select("client_id, starts_at, status, price").in("client_id", ids).in("status", ["held", "cancelled_late"]),
    supabase.from("payments").select("client_id, amount, kind").in("client_id", ids),
    supabase.from("punch_card_usage").select("*").in("client_id", ids),
    supabase.from("payment_requests").select("client_id").in("client_id", ids).eq("status", "open"),
    // Each client's latest session that already took place: the "report" button.
    reports
      ? supabase
          .from("sessions")
          .select("id, client_id, starts_at, summary:session_summaries(session_id)")
          .in("client_id", ids)
          .in("status", ["planned", "held"])
          .lte("starts_at", now.toISOString())
          .gte("starts_at", israelToUtc(addDays(today, -120), "00:00").toISOString())
          .order("starts_at", { ascending: false })
      : Promise.resolve({ data: [] }),
    // Invoice contact (migration 0022); empty before it runs.
    supabase.from("clients").select("id, invoice_email, invoice_phone").in("id", ids),
  ]);
  // Each client's next planned session (and whether it is a fixed weekly one).
  const [{ data: nextData }, { data: inactiveData }] = await Promise.all([
    supabase
      .from("sessions")
      .select("client_id, starts_at, series_id")
      .in("client_id", ids)
      .eq("status", "planned")
      .gte("starts_at", now.toISOString())
      .order("starts_at"),
    showInactive
      ? supabase.from("clients").select("id, full_name").eq("therapist_id", myId).eq("is_active", false).order("full_name")
      : Promise.resolve({ data: [] }),
  ]);
  const nextByClient = new Map<string, { starts_at: string; series_id: string | null }>();
  for (const n of (nextData ?? []) as { client_id: string; starts_at: string; series_id: string | null }[]) {
    if (!nextByClient.has(n.client_id)) nextByClient.set(n.client_id, n);
  }
  const DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
  const slotText = (id: string) => {
    const n = nextByClient.get(id);
    if (!n) return "אין טיפול קבוע ביומן";
    const d = new Date(n.starts_at);
    const day = dayKey(d);
    const when = `${DAYS[new Date(`${day}T12:00:00Z`).getUTCDay()]} ${timeOf(d)}`;
    const date = formatDate(day).slice(0, -5);
    return n.series_id ? `קבוע: ${when} · הבא ${date}` : `הבא: ${when}, ${date}`;
  };
  const inactive = (inactiveData ?? []) as { id: string; full_name: string }[];
  const waLink = (phone: string | null) => {
    const d = (phone ?? "").replace(/\D/g, "");
    const n = d.startsWith("972") ? d : d.startsWith("0") ? `972${d.slice(1)}` : "";
    return n.length >= 11 ? `https://wa.me/${n}` : null;
  };
  const invoice = new Map(
    ((invoiceData ?? []) as { id: string; invoice_email: string | null; invoice_phone: string | null }[]).map((r) => [r.id, r]),
  );
  const lastByClient = new Map<string, { id: string; starts_at: string; reported: boolean }>();
  for (const x of (lastData ?? []) as unknown as { id: string; client_id: string; starts_at: string; summary: { session_id: string } | null }[]) {
    if (!lastByClient.has(x.client_id)) lastByClient.set(x.client_id, { id: x.id, starts_at: x.starts_at, reported: !!x.summary });
  }
  const charges = (chargeData ?? []) as Charge[];
  const pays = (payData ?? []) as { client_id: string; amount: number; kind: string }[];
  const cards = (cardsData ?? []) as CardUsage[];
  const requested = new Set((reqData ?? []).map((r) => r.client_id as string));

  const rows = clients.map((c) => {
    const mine = charges.filter((x) => x.client_id === c.id);
    const heldMonth = mine.filter((x) => x.status === "held" && x.starts_at >= monthStart && x.starts_at < monthEnd).length;
    const card = c.payment_method === "single" ? null : cardStatus(cards.filter((x) => x.client_id === c.id), today);
    const billed = c.payment_method === "single" ? mine.reduce((n, x) => n + x.price, 0) : 0;
    const paid = pays.filter((p) => p.client_id === c.id && p.kind === "single").reduce((n, p) => n + p.amount, 0);
    const open = Math.max(0, billed - paid);
    const unpaidCount = c.rate > 0 ? Math.round(open / c.rate) : 0;
    const last = lastByClient.get(c.id);
    const tags: ClientTag[] = [];
    if (reports && last && !last.reported) tags.push("report");
    if (money && c.payment_method === "single" && open > 0) tags.push("debt");
    if (c.payment_method !== "single" && (!card || card.renew)) tags.push("renew");
    if (tags.length) tags.push("needs");
    const text = [c.full_name, c.payer?.full_name, c.payer ? c.payer.phone : c.phone, c.payer ? c.payer.email : c.email].filter(Boolean).join(" ");
    return { c, heldMonth, card, open, unpaidCount, tags, text };
  });
  // Clients who need something (report, payment, renewal) come first.
  rows.sort((a, b) => Number(b.tags.length > 0) - Number(a.tags.length > 0) || a.c.full_name.localeCompare(b.c.full_name, "he"));
  const counts = (["needs", "debt", "renew", "report"] as ClientTag[]).reduce(
    (m, t) => ({ ...m, [t]: rows.filter((r) => r.tags.includes(t)).length }),
    {} as Record<ClientTag, number>,
  );

  const heldThisMonth = rows.reduce((n, r) => n + r.heldMonth, 0);
  const heldThisWeek = charges.filter((x) => x.status === "held" && x.starts_at >= weekStartIso && x.starts_at < weekEndIso).length;
  const openTotal = rows.reduce((n, r) => n + r.open, 0);
  const openCount = rows.reduce((n, r) => n + r.unpaidCount, 0);
  const isOwner = profile.realRole === "owner" && !profile.viewAs;
  // Owner only: money in this month from these clients (singles held + cards bought).
  const monthIncome = isOwner
    ? charges
        .filter((x) => x.starts_at >= monthStart && x.starts_at < monthEnd && clients.find((c) => c.id === x.client_id)?.payment_method === "single")
        .reduce((n, x) => n + x.price, 0) +
      cards.filter((k) => k.purchased_on.startsWith(month) && k.paid_note !== "ייבוא מהאקסל").reduce((n, k) => n + k.amount_paid, 0)
    : 0;

  return (
    <>
      {tiles && (
      <div className="grid grid-cols-2 gap-3 md:grid-cols-[repeat(auto-fit,minmax(170px,1fr))]">
        <Tile icon="check" tone="sage" label="טיפולים החודש" value={String(heldThisMonth)} sub={`התקיימו עד ${formatDate(today).slice(0, -5)}`} />
        <Tile icon="calendar" label="טיפולים בשבוע הזה" value={String(heldThisWeek)} sub={isOwner ? "היעד שלך: 8–12 בשבוע" : "שהתקיימו"} />
        {isOwner && <Tile icon="money" tone="sand" label="הכנסות החודש" value={formatShekel(monthIncome)} sub="טיפולים בודדים שהתקיימו (גם אם עוד לא שולמו) + כרטיסיות שנקנו" />}
        {money && (
          <Tile
            icon="card"
            label="ממתין לתשלום"
            value={formatShekel(openTotal)}
            sub={openCount ? `${openCount} טיפולים שהתקיימו ועוד לא שולמו` : "כל הטיפולים שהתקיימו שולמו"}
            alert={openTotal > 0}
          />
        )}
      </div>
      )}

      {children}

      <Card
        title={`המטופלים שלי · ${clients.length}`}
        actions={
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
            {showImport && (
              <Link href="/owner/import" className="flex min-h-11 items-center justify-center rounded-lg border border-primary bg-white px-4 text-primary">
                ייבוא מהאקסל
              </Link>
            )}
            <Link href="/clients/new" className={"flex min-h-11 items-center justify-center rounded-lg bg-primary px-4 font-semibold text-white hover:bg-primary-dark" + (showImport ? "" : " col-span-2")}>
              + מטופל חדש
            </Link>
          </div>
        }
      >
        {money && <p className="hidden text-[13px] text-muted md:block">כמו בגיליון התשלומים, רק מתעדכן לבד מכל דיווח ותשלום.</p>}
        {clients.length === 0 ? (
          <p className="text-muted">עדיין אין מטופלים. לחץ על &quot;מטופל חדש&quot; כדי להוסיף.</p>
        ) : (
          <ClientFilter counts={counts}>
          {/* Phone: one card per client (as in the prototype's table, row by row). */}
          <ul className="flex flex-col gap-3 md:hidden">
            <NoMatch items={rows} />
            {rows.map(({ c, heldMonth, card, open, unpaidCount, tags, text }) => {
              const isCard = c.payment_method !== "single";
              const renew = isCard && (!card || card.renew);
              const last = lastByClient.get(c.id);
              return (
                <FilterItem key={c.id} text={text} tags={tags}>
                <li className="flex flex-col gap-3 rounded-xl border border-line bg-white/70 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link href={`/clients/${c.id}`} className="text-[17px] font-semibold text-primary underline">
                        {c.full_name}
                      </Link>
                      <p className="text-[13px] text-muted">{c.payer ? `הורה: ${c.payer.full_name}` : "עצמאי/ת"}</p>
                      <p className="mt-0.5 text-[13px] font-medium text-primary">{slotText(c.id)}</p>
                    </div>
                    <span className="shrink-0 rounded-full bg-sand px-2.5 py-1 text-[12px] tabular-nums text-primary">{heldMonth} החודש</span>
                  </div>

                  <ContactEditor
                    compact
                    clientId={c.id}
                    clientName={c.full_name}
                    payerName={c.payer?.full_name ?? null}
                    contact={{
                      phone: c.payer ? c.payer.phone : c.phone,
                      email: c.payer ? c.payer.email : c.email,
                      invoiceEmail: invoice.get(c.id)?.invoice_email ?? null,
                      invoicePhone: invoice.get(c.id)?.invoice_phone ?? null,
                    }}
                  />
                  {waLink(c.payer ? c.payer.phone : c.phone) && (
                    <a
                      href={waLink(c.payer ? c.payer.phone : c.phone)!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex min-h-10 items-center justify-center rounded-lg border border-[#1F8F4E] text-sm font-semibold text-[#17703C] hover:bg-[#EAF6EE]"
                    >
                      צ&apos;אט בוואטסאפ{c.payer ? ` עם ${c.payer.full_name.split(" ")[0]}` : ""}
                    </a>
                  )}

                  <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                    <div>
                      <dt className="text-[12px] text-muted">אופן תשלום</dt>
                      <dd>
                        {PAYMENT_LABEL[c.payment_method]}
                        {money ? ` · ${formatShekel(c.rate)}` : ""}
                      </dd>
                    </div>
                    {money && (
                      <div>
                        <dt className="text-[12px] text-muted">ממתין לתשלום</dt>
                        <dd>
                          {isCard ? (
                            <span className="text-muted">{card ? "שולם מראש" : "—"}</span>
                          ) : open > 0 ? (
                            <span className="font-semibold text-alert-ink">
                              פתוח: {formatShekel(open)}
                              {unpaidCount ? ` (${unpaidCount})` : ""}
                            </span>
                          ) : (
                            <span className="text-[#22582C]">שולם</span>
                          )}
                        </dd>
                      </div>
                    )}
                    {isCard && (
                      <div className="col-span-2">
                        <dt className="text-[12px] text-muted">כרטיסייה</dt>
                        {card ? (
                          <dd className="flex flex-col gap-1">
                            <span className={card.renew ? "font-semibold text-[#6B4A12]" : ""}>{card.text}</span>
                            <span
                              className="h-2 overflow-hidden rounded-full bg-[#EFE7D8]"
                              role="meter"
                              aria-valuemin={0}
                              aria-valuemax={card.size}
                              aria-valuenow={card.used}
                              aria-label="ניצול הכרטיסייה"
                            >
                              <span
                                className={"block h-full rounded-full " + (card.renew ? "bg-peach" : "bg-ocean")}
                                style={{ width: `${Math.min(100, (card.used / Math.max(1, card.size)) * 100)}%` }}
                              />
                            </span>
                          </dd>
                        ) : (
                          <dd className="text-muted">אין כרטיסייה רשומה</dd>
                        )}
                      </div>
                    )}
                    {reports && (
                      <div className="col-span-2">
                        <dt className="text-[12px] text-muted">טיפול אחרון</dt>
                        <dd className={last && !last.reported ? "font-semibold text-alert-ink" : ""}>
                          {last ? `${formatDate(dayKey(new Date(last.starts_at))).slice(0, -5)} · ${last.reported ? "דווח" : "לא דווח"}` : "—"}
                        </dd>
                      </div>
                    )}
                  </dl>

                  {(last || (money && (requested.has(c.id) || renew || (!isCard && open > 0)))) && (
                    <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
                      {reports && last && <ReportButton sessionId={last.id} label={last.reported ? "עריכת הדיווח" : "דיווח על הטיפול"} />}
                      {money &&
                        (requested.has(c.id) ? (
                          <span className="text-[12px] text-muted">נשלחה דרישת תשלום</span>
                        ) : renew ? (
                          <SendLinkButton clientId={c.id} kind={c.payment_method} label="הצעת חידוש" />
                        ) : !isCard && open > 0 ? (
                          <SendLinkButton clientId={c.id} kind="single" label="בקשת תשלום" />
                        ) : null)}
                    </div>
                  )}
                </li>
                </FilterItem>
              );
            })}
            {money && openTotal > 0 && (
              <li className="rounded-xl bg-sand px-4 py-3 text-sm font-semibold">סה״כ ממתין לתשלום: {formatShekel(openTotal)}</li>
            )}
          </ul>

          <div className="hidden overflow-x-auto md:block">
            <table className={"w-full border-collapse text-sm " + (money ? "min-w-[1220px]" : "min-w-[920px]")}>
              <thead>
                <tr className="text-right text-[13px] text-muted">
                  <Th>מטופל</Th>
                  <Th>משלם</Th>
                  <Th>טלפון ומייל</Th>
                  {money && <Th>תעריף</Th>}
                  <Th>טיפולים החודש</Th>
                  {reports && <Th>טיפול אחרון</Th>}
                  <Th>טיפול הבא</Th>
                  <Th>אופן תשלום</Th>
                  <Th>מצב כרטיסייה</Th>
                  {money && <Th>חשבוניות ויתרה</Th>}
                  {money && <Th>{""}</Th>}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ c, heldMonth, card, open, unpaidCount, tags, text }) => {
                  const isCard = c.payment_method !== "single";
                  const renew = isCard && (!card || card.renew);
                  return (
                    <FilterItem key={c.id} text={text} tags={tags}>
                    <tr className="border-b border-[#EDE4D3]">
                      <td className="px-2 py-3">
                        <Link href={`/clients/${c.id}`} className="font-semibold text-primary underline">
                          {c.full_name}
                        </Link>
                      </td>
                      <td className="px-2 py-3 text-muted">{c.payer ? `הורה: ${c.payer.full_name}` : "עצמאי/ת"}</td>
                      <td className="px-2 py-2">
                        <ContactEditor
                          compact
                          clientId={c.id}
                          clientName={c.full_name}
                          payerName={c.payer?.full_name ?? null}
                          contact={{
                            phone: c.payer ? c.payer.phone : c.phone,
                            email: c.payer ? c.payer.email : c.email,
                            invoiceEmail: invoice.get(c.id)?.invoice_email ?? null,
                            invoicePhone: invoice.get(c.id)?.invoice_phone ?? null,
                          }}
                        />
                      </td>
                      {money && <td className="px-2 py-3 tabular-nums">{formatShekel(c.rate)}</td>}
                      <td className="px-2 py-3 tabular-nums">{heldMonth}</td>
                      {reports && (
                        <td className="px-2 py-2 text-[13px]">
                          {lastByClient.has(c.id) ? (
                            <span className="flex flex-wrap items-center gap-2">
                              <span className={lastByClient.get(c.id)!.reported ? "text-muted" : "font-semibold text-alert-ink"}>
                                {formatDate(dayKey(new Date(lastByClient.get(c.id)!.starts_at))).slice(0, -5)}
                                {lastByClient.get(c.id)!.reported ? " · דווח" : " · לא דווח"}
                              </span>
                              <ReportButton sessionId={lastByClient.get(c.id)!.id} label={lastByClient.get(c.id)!.reported ? "עריכה" : "דיווח"} />
                            </span>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                      )}
                      <td className="px-2 py-3 text-[13px]">{slotText(c.id)}</td>
                      <td className="px-2 py-3">{PAYMENT_LABEL[c.payment_method]}</td>
                      <td className="px-2 py-3 text-[13px]">
                        {!isCard ? "—" : card ? (
                          <span className={card.renew ? "font-semibold text-[#6B4A12]" : ""}>{card.text}</span>
                        ) : (
                          <span className="text-muted">אין כרטיסייה רשומה</span>
                        )}
                      </td>
                      {money && (
                      <td className="px-2 py-3 text-[13px]">
                        {isCard ? (
                          <span className="text-muted">{card ? "שולם מראש" : "—"}</span>
                        ) : open > 0 ? (
                          <span className="font-semibold text-alert-ink">
                            פתוח: {formatShekel(open)}
                            {unpaidCount ? ` (${unpaidCount})` : ""}
                          </span>
                        ) : (
                          <span className="text-[#22582C]">שולם</span>
                        )}
                      </td>
                      )}
                      {money && (
                      <td className="px-2 py-2">
                        {requested.has(c.id) ? (
                          <span className="text-[12px] text-muted">נשלחה דרישה</span>
                        ) : renew ? (
                          <SendLinkButton clientId={c.id} kind={c.payment_method} label="הצעת חידוש" />
                        ) : !isCard && open > 0 ? (
                          <SendLinkButton clientId={c.id} kind="single" label="בקשת תשלום" />
                        ) : null}
                      </td>
                      )}
                    </tr>
                    </FilterItem>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="text-[13px] font-semibold">
                  <td className="px-2 py-2.5">סה״כ</td>
                  <td />
                  <td />
                  {money && <td />}
                  <td className="px-2 py-2.5 tabular-nums">{heldThisMonth}</td>
                  {reports && <td />}
                  <td />
                  <td />
                  <td />
                  {money && <td className="px-2 py-2.5 tabular-nums">{openTotal > 0 ? `פתוח: ${formatShekel(openTotal)}` : ""}</td>}
                  {money && <td />}
                </tr>
              </tfoot>
            </table>
          </div>
          </ClientFilter>
        )}
        {showInactive && inactive.length > 0 && (
          <details className="rounded-xl border border-line bg-sand p-3 text-sm">
            <summary className="min-h-9 cursor-pointer font-semibold">לא פעילים · {inactive.length}</summary>
            <ul className="mt-2 flex flex-col divide-y divide-[#EDE4D3]">
              {inactive.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2 py-2">
                  <Link href={`/clients/${c.id}`} className="text-primary underline">
                    {c.full_name}
                  </Link>
                  <form action={setClientActiveAction.bind(null, c.id, true)}>
                    <button type="submit" className="min-h-9 rounded-lg border border-primary bg-white px-3 text-[13px] text-primary">
                      החזרה לפעילים
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </details>
        )}
        {money && (
        <p className="text-[12px] text-muted">
          ממתין לתשלום (יתרה פתוחה) = מפגשים בודדים שהתקיימו (או בוטלו מאוחר) פחות תשלומים שהתקבלו, מאז תחילת העבודה במערכת. תשלום שהתקבל מחוץ
          למערכת (ביט, מזומן) רושמים בדף המטופל.
        </p>
        )}
      </Card>
    </>
  );
}

export function Th({ children }: { children: React.ReactNode }) {
  return <th className="bg-[#F4EEE2] px-3 py-2.5 font-medium first:rounded-r-xl last:rounded-l-xl">{children}</th>;
}
