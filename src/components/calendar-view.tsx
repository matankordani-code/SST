"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { changeSeriesFromAction, createSessionAction, moveSessionAction, removeSeriesFromAction, removeSessionAction } from "@/app/sessions/actions";
import { STATUS_LABEL, type SessionStatus } from "@/lib/sessions";

export type CalView = "day" | "week" | "month";

export type CalEvent = {
  kind: "session" | "training";
  id: string;
  day: string; // "YYYY-MM-DD" (Israel)
  time: string; // "HH:MM"
  duration: number; // minutes
  title: string;
  sub: string; // therapist (whole center) or coach
  status?: SessionStatus;
  capacity?: number;
  past: boolean;
  color: string;
  // Part of a weekly series (can be removed from here on).
  series?: boolean;
  // Sessions: who gets a WhatsApp reminder (parent or client) and the therapist.
  wa?: { phone: string; to: string; therapist: string };
};

type Panel = { kind: "none" } | { kind: "book"; day: string; time: string } | { kind: "event"; ev: CalEvent };

const HOUR_PX = 52;
const COMPACT_HOUR_PX = 38;
const DAY_SHORT = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];
const DAY_LONG = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

const addDays = (key: string, n: number) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const weekday = (key: string) => new Date(`${key}T12:00:00Z`).getUTCDay();
const dm = (key: string) => `${Number(key.slice(8, 10))}.${Number(key.slice(5, 7))}`;
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const movable = (e: CalEvent) => e.kind === "session" && e.status === "planned";

// Looks of a block: planned = solid color; waiting for a report = dashed;
// held = light tint with ✓; cancelled = grey, struck through; training = sand.
function blockStyle(e: CalEvent): { className: string; style: React.CSSProperties } {
  if (e.kind === "training") return { className: "border border-[#CCB89E] bg-[#F3EADB] text-[#5E4A30]", style: {} };
  if (e.status === "cancelled_ontime" || e.status === "cancelled_late")
    return { className: "border border-[#D9D1C2] bg-[#F3EFE7] text-[#5A6468] line-through", style: {} };
  if (e.status === "held") return { className: "border text-ink", style: { background: `${e.color}1F`, borderColor: `${e.color}66` } };
  if (e.past) return { className: "border-2 border-dashed bg-white text-ink", style: { borderColor: e.color } };
  return { className: "border border-transparent text-white", style: { background: e.color } };
}

// Side-by-side columns for sessions that overlap on the same day.
function layout(dayEvents: CalEvent[]) {
  const sorted = [...dayEvents].sort((a, b) => mins(a.time) - mins(b.time));
  const out = new Map<string, { lane: number; lanes: number }>();
  let cluster: { ev: CalEvent; lane: number }[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const lanes = Math.max(1, ...cluster.map((c) => c.lane + 1));
    for (const c of cluster) out.set(c.ev.id, { lane: c.lane, lanes });
    cluster = [];
  };
  for (const ev of sorted) {
    const s = mins(ev.time);
    if (s >= clusterEnd) flush();
    const taken = new Set(cluster.filter((c) => mins(c.ev.time) + c.ev.duration > s).map((c) => c.lane));
    let lane = 0;
    while (taken.has(lane)) lane++;
    cluster.push({ ev, lane });
    clusterEnd = Math.max(clusterEnd, s + ev.duration);
  }
  flush();
  return out;
}

export function CalendarView({
  view,
  from,
  days,
  month,
  today,
  events,
  clients,
  dayHref,
  mailOn,
  location,
}: {
  view: CalView;
  from: string;
  days: number;
  month: string; // "YYYY-MM" (month view)
  today: string;
  events: CalEvent[];
  clients: { id: string; label: string }[];
  dayHref: Record<string, string>;
  // Automatic emails to clients (paused for now by the owner).
  mailOn: boolean;
  // Where sessions take place, for the WhatsApp reminder text.
  location: string;
}) {
  const [panel, setPanel] = useState<Panel>({ kind: "none" });
  const [busy, start] = useTransition();
  const dayList = Array.from({ length: days }, (_, i) => addDays(from, i));
  const close = () => setPanel({ kind: "none" });

  function move(ev: CalEvent, day: string, time: string) {
    if (ev.day === day && ev.time === time) return;
    const fd = new FormData();
    fd.set("date", day);
    fd.set("time", time);
    start(async () => {
      await moveSessionAction(ev.id, fd);
      close();
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {view === "month" ? (
        <MonthGrid dayList={dayList} month={month} today={today} events={events} dayHref={dayHref} onEvent={(ev) => setPanel({ kind: "event", ev })} />
      ) : (
        <TimeGrid
          dayList={dayList}
          today={today}
          events={events}
          dayHref={dayHref}
          single={view === "day"}
          busy={busy}
          onSlot={(day, time) => setPanel({ kind: "book", day, time })}
          onEvent={(ev) => setPanel({ kind: "event", ev })}
          onDrop={(ev, day, time) => {
            if (window.confirm(`להזיז את המפגש של ${ev.title} ל${DAY_LONG[weekday(day)]} ${dm(day)} בשעה ${time}?${mailOn ? "\nהמטופל יקבל הודעה במייל." : ""}`))
              move(ev, day, time);
          }}
        />
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted">
        <span>{view === "month" ? "לחיצה על יום פותחת אותו." : "לחיצה על שעה פנויה קובעת טיפול. כדי להזיז: בטלפון לוחצים לחיצה ארוכה על טיפול וגוררים, במחשב פשוט גוררים."}</span>
        <span className="flex items-center gap-1.5"><i className="size-3 rounded-sm border-2 border-dashed border-primary" />ממתין לדיווח</span>
        <span className="flex items-center gap-1.5"><i className="size-3 rounded-sm bg-primary/15" />התקיים</span>
        <span className="flex items-center gap-1.5"><i className="size-3 rounded-sm border border-[#CCB89E] bg-[#F3EADB]" />אימון קהילה</span>
      </div>

      {panel.kind !== "none" && (
        <Sheet onClose={close} title={panel.kind === "book" ? "קביעת טיפול" : panel.ev.kind === "training" ? "אימון קהילה" : "טיפול"}>
          {panel.kind === "book" ? (
            <BookForm day={panel.day} time={panel.time} clients={clients} onDone={close} mailOn={mailOn} />
          ) : (
            <EventDetails ev={panel.ev} busy={busy} mailOn={mailOn} today={today} location={location} onMove={(d, t) => move(panel.ev, d, t)} onRemove={() => start(async () => { await removeSessionAction(panel.ev.id); close(); })} onRemoveSeries={() => start(async () => { await removeSeriesFromAction(panel.ev.id); close(); })} />
          )}
        </Sheet>
      )}
    </div>
  );
}

function TimeGrid({
  dayList,
  today,
  events,
  dayHref,
  single,
  busy,
  onSlot,
  onEvent,
  onDrop,
}: {
  dayList: string[];
  today: string;
  events: CalEvent[];
  dayHref: Record<string, string>;
  single: boolean;
  busy: boolean;
  onSlot: (day: string, time: string) => void;
  onEvent: (ev: CalEvent) => void;
  onDrop: (ev: CalEvent, day: string, time: string) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  // Dragging a session to a new time. Mouse: press and move. Finger: hold
  // for a moment (so a normal swipe still scrolls), then move.
  const [drag, setDrag] = useState<{ ev: CalEvent; day: string; time: string } | null>(null);
  const justDragged = useRef(false);
  // Week: compact, so Sunday–Saturday and 8:00–21:00 fit on one screen.
  const hourPx = single ? HOUR_PX : COMPACT_HOUR_PX;
  const startH = Math.min(8, ...events.map((e) => Math.floor(mins(e.time) / 60)));
  const endH = Math.max(21, ...events.map((e) => Math.ceil((mins(e.time) + e.duration) / 60)));
  const hours = Array.from({ length: endH - startH }, (_, i) => startH + i);
  const height = hours.length * hourPx;
  const timeAt = (el: HTMLElement, clientY: number) => {
    const y = clientY - el.getBoundingClientRect().top;
    const m = Math.max(0, Math.floor(((y / hourPx) * 60) / 15) * 15);
    return hhmm(Math.min(startH * 60 + m, endH * 60 - 15));
  };

  function startDrag(ev: CalEvent, e: React.PointerEvent<HTMLElement>) {
    if (!movable(ev) || busy || e.button !== 0) return;
    const sx = e.clientX;
    const sy = e.clientY;
    const offset = e.clientY - e.currentTarget.getBoundingClientRect().top;
    const touch = e.pointerType !== "mouse";
    let active = false;
    let target: { day: string; time: string } | null = null;

    const activate = () => {
      active = true;
      navigator.vibrate?.(15);
      setDrag({ ev, day: ev.day, time: ev.time });
    };
    const timer = touch ? setTimeout(activate, 380) : null;

    const onMove = (m: PointerEvent) => {
      if (!active) {
        if (Math.hypot(m.clientX - sx, m.clientY - sy) <= 8) return;
        // A swipe before the hold: let the page scroll.
        if (touch) return cleanup();
        activate();
      }
      const col = document.elementFromPoint(m.clientX, m.clientY)?.closest<HTMLElement>("[data-day]");
      if (!col?.dataset.day) return;
      target = { day: col.dataset.day, time: timeAt(col, m.clientY - offset) };
      setDrag({ ev, ...target });
    };
    // While dragging by finger, the page must not scroll.
    const onTouchMove = (t: TouchEvent) => {
      if (active) t.preventDefault();
    };
    const onUp = () => {
      const wasActive = active;
      const to = target;
      cleanup();
      if (!wasActive) return;
      justDragged.current = true;
      setTimeout(() => (justDragged.current = false), 400);
      setDrag(null);
      if (to && (to.day !== ev.day || to.time !== ev.time)) onDrop(ev, to.day, to.time);
    };
    const onCancel = () => {
      cleanup();
      setDrag(null);
    };
    function cleanup() {
      if (timer) clearTimeout(timer);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("touchmove", onTouchMove);
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("touchmove", onTouchMove, { passive: false });
  }

  // Phone, week view: start scrolled to today.
  useEffect(() => {
    const el = scroller.current?.querySelector<HTMLElement>("[data-today]");
    if (el && scroller.current && !single) scroller.current.scrollLeft = el.offsetLeft - scroller.current.clientWidth + el.offsetWidth + 56;
  }, [single]);

  return (
    <div ref={scroller} className={"overflow-x-auto rounded-xl border border-line bg-white " + (busy ? "opacity-60" : "")}>
      <div>
        {/* Day headers */}
        <div className="sticky top-0 z-10 flex border-b border-line bg-card">
          <div className={"sticky start-0 z-[6] shrink-0 bg-card " + (single ? "w-12" : "w-9")} />
          {dayList.map((d) => (
            <Link
              key={d}
              scroll={false}
              href={dayHref[d]}
              data-today={d === today ? "" : undefined}
              className={"flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center border-s border-line text-[12px] " + (d === today ? "text-primary" : "text-muted")}
            >
              <span>{single ? DAY_LONG[weekday(d)] : DAY_SHORT[weekday(d)]}</span>
              <span className={"grid place-items-center rounded-full font-semibold " + (single ? "size-7 text-[15px] " : "size-6 text-[13px] ") + (d === today ? "bg-primary text-white" : "text-ink")}>
                {Number(d.slice(8, 10))}
              </span>
            </Link>
          ))}
        </div>

        <div className="flex" style={{ height }}>
          {/* Hours */}
          <div className={"sticky start-0 z-[6] shrink-0 border-e border-line bg-white " + (single ? "w-12" : "w-9")}>
            {hours.map((h, i) => (
              <span key={h} className="absolute inset-x-0 block -translate-y-1/2 text-center text-[10.5px] tabular-nums text-muted" style={{ top: i * hourPx }} dir="ltr">
                {i > 0 ? (single ? `${String(h).padStart(2, "0")}:00` : String(h)) : ""}
              </span>
            ))}
          </div>

          {dayList.map((d) => {
            const dayEvents = events.filter((e) => e.day === d);
            const lanes = layout(dayEvents);
            return (
              <div
                key={d}
                className={"relative min-w-0 flex-1 cursor-pointer border-s border-line " + (d === today ? "bg-[#F6FAFB]" : "")}
                style={{
                  backgroundImage: `repeating-linear-gradient(to bottom, #EFE7D8 0 1px, transparent 1px ${hourPx}px)`,
                }}
                onClick={(e) => {
                  if (e.target === e.currentTarget) onSlot(d, timeAt(e.currentTarget, e.clientY));
                }}
                data-day={d}
                role="presentation"
              >
                {d === today && <NowLine startH={startH} height={height} hourPx={hourPx} />}
                {drag && drag.day === d && (
                  <div
                    className="pointer-events-none absolute inset-x-0.5 z-20 rounded-lg border-2 border-dashed border-primary bg-primary/10 px-1.5 py-1 text-[12px] font-semibold text-primary"
                    style={{ top: ((mins(drag.time) - startH * 60) / 60) * hourPx, height: Math.max(22, (drag.ev.duration / 60) * hourPx - 2) }}
                    aria-hidden="true"
                  >
                    {drag.time} · {drag.ev.title}
                  </div>
                )}
                {dayEvents.map((ev) => {
                  const { lane, lanes: n } = lanes.get(ev.id) ?? { lane: 0, lanes: 1 };
                  const top = ((mins(ev.time) - startH * 60) / 60) * hourPx;
                  const h = Math.max(18, (ev.duration / 60) * hourPx - 2);
                  const look = blockStyle(ev);
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      onPointerDown={(e) => startDrag(ev, e)}
                      onContextMenu={(e) => movable(ev) && e.preventDefault()}
                      onClick={() => !justDragged.current && onEvent(ev)}
                      className={
                        "absolute select-none overflow-hidden text-start leading-tight shadow-sm [-webkit-touch-callout:none] " +
                        (single ? "rounded-lg px-1.5 py-1 text-[12px] " : "rounded-md px-px py-0.5 text-[9.5px] leading-[1.15] sm:px-1 sm:text-[11.5px] ") +
                        look.className +
                        (drag?.ev.id === ev.id ? " opacity-40" : "")
                      }
                      style={{ ...look.style, top, height: h, insetInlineStart: `calc(${(lane / n) * 100}% + 2px)`, width: `calc(${100 / n}% - 4px)` }}
                      aria-label={`${ev.time} ${ev.title}${ev.status ? `, ${STATUS_LABEL[ev.status]}` : ""}`}
                    >
                      {/* Week view: the whole name, wrapping onto a second line if needed
                          (the time is clear from the row; it shows when there is room). */}
                      <span className={"block font-semibold " + (single ? "truncate" : "whitespace-normal tracking-tight")}>
                        {ev.status === "held" ? "✓ " : ""}
                        {ev.title}
                      </span>
                      {(single || h >= 34) && <span className="block tabular-nums opacity-90">{ev.time}</span>}
                      {ev.sub && h > 56 && single && <span className="block truncate opacity-90">{ev.sub}</span>}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function NowLine({ startH, height, hourPx }: { startH: number; height: number; hourPx: number }) {
  const [top, setTop] = useState<number | null>(null);
  useEffect(() => {
    const set = () => {
      const t = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
      setTop(((mins(t) - startH * 60) / 60) * hourPx);
    };
    set();
    const id = setInterval(set, 60_000);
    return () => clearInterval(id);
  }, [startH, hourPx]);
  if (top === null || top < 0 || top > height) return null;
  return <div className="pointer-events-none absolute inset-x-0 z-[5] h-0.5 bg-[#C2683F]" style={{ top }} aria-hidden="true" />;
}

function MonthGrid({
  dayList,
  month,
  today,
  events,
  dayHref,
  onEvent,
}: {
  dayList: string[];
  month: string;
  today: string;
  events: CalEvent[];
  dayHref: Record<string, string>;
  onEvent: (ev: CalEvent) => void;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-white">
      <div className="grid grid-cols-7 border-b border-line bg-card text-center text-[12px] text-muted">
        {DAY_SHORT.map((d) => (
          <span key={d} className="py-2">
            {d}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {dayList.map((d) => {
          const list = events.filter((e) => e.day === d).sort((a, b) => mins(a.time) - mins(b.time));
          const inMonth = d.startsWith(month);
          return (
            <div key={d} className={"flex min-h-20 min-w-0 flex-col gap-0.5 border-b border-s border-line p-1 sm:min-h-28 " + (inMonth ? "" : "bg-[#FAF7F0]")}>
              <Link
                scroll={false}
                href={dayHref[d]}
                className={
                  "grid size-7 place-items-center self-center rounded-full text-[13px] sm:self-start " +
                  (d === today ? "bg-primary font-semibold text-white" : inMonth ? "text-ink hover:bg-sand" : "text-[#9AA4A8]")
                }
                aria-label={`יום ${DAY_LONG[weekday(d)]} ${dm(d)}, ${list.length} אירועים`}
              >
                {Number(d.slice(8, 10))}
              </Link>
              {/* Phone: dots. Wider screens: time + name. */}
              <Link scroll={false} href={dayHref[d]} className="flex flex-wrap justify-center gap-0.5 sm:hidden" aria-hidden="true" tabIndex={-1}>
                {list.slice(0, 6).map((e) => (
                  <i key={e.id} className="size-1.5 rounded-full" style={{ background: e.kind === "training" ? "#B39B79" : e.color }} />
                ))}
              </Link>
              <div className="hidden flex-col gap-0.5 sm:flex">
                {list.slice(0, 3).map((e) => {
                  const look = blockStyle(e);
                  return (
                    <button
                      key={e.id}
                      type="button"
                      onClick={() => onEvent(e)}
                      className={"truncate rounded px-1 py-0.5 text-start text-[11.5px] leading-tight " + look.className}
                      style={look.style}
                    >
                      <span dir="ltr">{e.time}</span> {e.title}
                    </button>
                  );
                })}
                {list.length > 3 && (
                  <Link scroll={false} href={dayHref[d]} className="px-1 text-[11.5px] text-primary hover:underline">
                    עוד {list.length - 3}
                  </Link>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#12303B]/30 sm:items-center" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className="flex max-h-[90vh] w-full max-w-md flex-col gap-4 overflow-y-auto rounded-t-2xl bg-card p-5 shadow-soft sm:rounded-2xl">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-lg font-semibold text-primary">{title}</h3>
          <button type="button" onClick={onClose} className="grid size-10 place-items-center rounded-lg border border-line text-lg" aria-label="סגירה">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const field = "min-h-11 rounded-lg border border-field bg-white px-2 text-[15px] text-ink";
const label = "flex flex-col gap-1 text-[13px] text-muted";

function BookForm({
  day,
  time,
  clients,
  onDone,
  mailOn,
}: {
  day: string;
  time: string;
  clients: { id: string; label: string }[];
  onDone: () => void;
  mailOn: boolean;
}) {
  const [state, action, pending] = useActionState(createSessionAction, undefined);
  useEffect(() => {
    if (state?.ok) onDone();
  }, [state, onDone]);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="stay" value="1" />
      <label className={label}>
        מטופל
        <select name="client_id" required defaultValue="" className={field}>
          <option value="" disabled>
            בחר מטופל
          </option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          תאריך
          <input type="date" name="date" required defaultValue={day} className={field} />
        </label>
        <label className={label}>
          שעה
          <input type="time" name="time" required defaultValue={time} step={300} className={field} />
        </label>
      </div>
      <label className={label}>
        משך (דקות)
        <input type="number" name="duration_min" min={15} max={240} defaultValue={60} className={field} />
      </label>
      <RepeatFields />
      {state?.error && (
        <p role="alert" className="rounded-lg bg-alert-bg px-3 py-2 text-sm text-alert-ink">
          {state.error}
        </p>
      )}
      <p className="text-[12px] text-muted">
        {mailOn ? "המטופל מקבל תזכורת במייל יום לפני ב-20:00." : "מיילים אוטומטיים למטופלים מושהים כרגע: לא תישלח תזכורת."}
      </p>
      <button type="submit" disabled={pending} className="min-h-12 rounded-lg bg-primary font-semibold text-white hover:bg-primary-dark disabled:opacity-60">
        {pending ? "קובע…" : "קביעה"}
      </button>
    </form>
  );
}

function EventDetails({
  ev,
  busy,
  mailOn,
  today,
  location,
  onMove,
  onRemove,
  onRemoveSeries,
}: {
  ev: CalEvent;
  busy: boolean;
  mailOn: boolean;
  today: string;
  location: string;
  onMove: (day: string, time: string) => void;
  onRemove: () => void;
  onRemoveSeries: () => void;
}) {
  const [day, setDay] = useState(ev.day);
  const [time, setTime] = useState(ev.time);
  const when = `יום ${DAY_LONG[weekday(ev.day)]} ${dm(ev.day)} · ${ev.time}–${hhmm(mins(ev.time) + ev.duration)}`;

  if (ev.kind === "training")
    return (
      <div className="flex flex-col gap-2">
        <p className="text-lg font-semibold">{ev.title}</p>
        <p className="text-muted">{when}</p>
        {ev.sub && <p>מאמן: {ev.sub}</p>}
        {ev.capacity ? <p>עד {ev.capacity} משתתפים</p> : null}
        <Link href="/club" className="flex min-h-11 items-center justify-center rounded-lg border border-primary text-primary">
          למועדון ולרשימת המשתתפים
        </Link>
      </div>
    );

  return (
    <div className="flex flex-col gap-3">
      <div>
        <p className="text-lg font-semibold">{ev.title}</p>
        <p className="text-muted">{when}</p>
        {ev.sub && <p className="text-[13px] text-muted">מטפל: {ev.sub}</p>}
        {ev.status && <p className="mt-1 text-sm">{ev.status === "planned" && ev.past ? "עבר וממתין לדיווח" : STATUS_LABEL[ev.status]}</p>}
      </div>
      <Link href={`/sessions/${ev.id}`} className="flex min-h-11 items-center justify-center rounded-lg bg-primary font-semibold text-white hover:bg-primary-dark">
        {ev.status === "planned" && ev.past ? "פתיחה ודיווח" : "פתיחת הטיפול"}
      </Link>
      {movable(ev) && !ev.past && <WhatsAppReminder ev={ev} today={today} location={location} />}
      {movable(ev) && (
        <>
          <div className="flex flex-col gap-2 rounded-xl border border-line p-3">
            <p className="text-sm font-semibold">{ev.series ? "שינוי יום ושעה · רק הטיפול הזה" : "שינוי יום ושעה"}</p>
            <div className="grid grid-cols-2 gap-2">
              <input type="date" value={day} onChange={(e) => setDay(e.target.value)} aria-label="תאריך חדש" className={field} />
              <input type="time" value={time} step={300} onChange={(e) => setTime(e.target.value)} aria-label="שעה חדשה" className={field} />
            </div>
            <button
              type="button"
              disabled={busy || (day === ev.day && time === ev.time) || !day || !time}
              onClick={() => onMove(day, time)}
              className="min-h-11 rounded-lg border border-primary bg-white text-primary disabled:opacity-50"
            >
              {busy ? "שומר…" : "שמירת השינוי"}
            </button>
            {mailOn && <p className="text-[12px] text-muted">המטופל יקבל הודעה במייל על השינוי.</p>}
          </div>
          <ChangeFrom ev={ev} />
          <button
            type="button"
            disabled={busy}
            onClick={() => window.confirm(`לבטל ולמחוק את הטיפול של ${ev.title} (${dm(ev.day)} ${ev.time})?${mailOn ? "\nהמטופל יקבל הודעה במייל." : ""}`) && onRemove()}
            className="min-h-11 rounded-lg border border-[#C9A48A] bg-white text-alert-ink disabled:opacity-50"
          >
            {ev.series ? "ביטול הטיפול הזה בלבד" : "מחיקת הטיפול"}
          </button>
          {ev.series && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                window.confirm(`להסיר את ${ev.title} מהלו״ז הקבוע, מ-${dm(ev.day)} והלאה?\nכל הטיפולים העתידיים שלו בסדרה יימחקו.`) && onRemoveSeries()
              }
              className="min-h-11 rounded-lg border border-[#C9A48A] bg-white text-alert-ink disabled:opacity-50"
            >
              הסרה מהלו״ז מכאן והלאה
            </button>
          )}
        </>
      )}
    </div>
  );
}

// Israeli mobile "050-1234567" → "972501234567" for a wa.me link.
function waNumber(phone: string) {
  const d = phone.replace(/\D/g, "");
  if (d.startsWith("972")) return d;
  if (d.startsWith("0")) return `972${d.slice(1)}`;
  return d;
}

// Optional: opens the therapist's own WhatsApp with a ready reminder to the
// parent (or client). Nothing is sent until they press send in WhatsApp.
function WhatsAppReminder({ ev, today, location }: { ev: CalEvent; today: string; location: string }) {
  const phone = ev.wa?.phone ? waNumber(ev.wa.phone) : "";
  if (phone.length < 11)
    return (
      <p className="rounded-xl bg-sand px-3 py-2 text-[13px] text-muted">
        תזכורת בוואטסאפ: אין מספר טלפון למטופל. אפשר להוסיף בעיפרון ✎ ליד המטופל ברשימת המטופלים.
      </p>
    );
  const first = (name: string) => name.trim().split(/\s+/)[0] ?? "";
  const when = ev.day === today ? "היום" : ev.day === addDays(today, 1) ? "מחר" : `ביום ${DAY_LONG[weekday(ev.day)]} ${dm(ev.day)}`;
  const self = ev.wa?.to && ev.wa.to === ev.title;
  const text =
    `היי ${first(ev.wa?.to ?? "")}, ` +
    `מתזכר את המפגש ${self ? "שלך" : `של ${first(ev.title)}`} ${when} בשעה ${ev.time}` +
    `${location ? ` (${location})` : ""}. נתראה!`;
  return (
    <a
      href={`https://wa.me/${phone}?text=${encodeURIComponent(text)}`}
      target="_blank"
      rel="noopener noreferrer"
      className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-[#1F8F4E] bg-white font-semibold text-[#17703C] hover:bg-[#EAF6EE]"
    >
      <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden="true">
        <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.3-.4.8-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3z" />
      </svg>
      תזכורת בוואטסאפ ל{first(ev.wa?.to ?? "")}
    </a>
  );
}

// Repeat: once / every week / every 2 weeks, and an optional end date.
function RepeatFields({ defaultRepeat = "0", defaultUntil = "" }: { defaultRepeat?: string; defaultUntil?: string }) {
  const [repeat, setRepeat] = useState(defaultRepeat);
  return (
    <div className="grid grid-cols-2 gap-3">
      <label className={label}>
        חוזר
        <select name="repeat" value={repeat} onChange={(e) => setRepeat(e.target.value)} className={field}>
          <option value="0">לא חוזר (פעם אחת)</option>
          <option value="1">כל שבוע</option>
          <option value="2">כל שבועיים</option>
        </select>
      </label>
      {repeat !== "0" && (
        <label className={label}>
          עד תאריך (לא חובה)
          <input type="date" name="until" defaultValue={defaultUntil} className={field} />
        </label>
      )}
      {repeat !== "0" && (
        <p className="col-span-2 text-[12px] text-muted">בלי תאריך סיום הטיפול נשאר קבוע ביומן עד שתסיר אותו.</p>
      )}
    </div>
  );
}

// "This and following": from this session on, a new day/time (like Google Calendar).
function ChangeFrom({ ev }: { ev: CalEvent }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(changeSeriesFromAction.bind(null, ev.id), undefined);
  if (state?.ok) return <p className="rounded-xl bg-[#E4F1E6] px-3 py-2 text-sm text-[#22582C]">הלו״ז עודכן מהתאריך החדש והלאה ✓</p>;
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="min-h-11 rounded-lg border border-primary bg-white text-primary">
        {ev.series ? "שינוי הטיפול הקבוע מכאן והלאה" : "להפוך לטיפול קבוע"}
      </button>
    );
  return (
    <form action={action} className="flex flex-col gap-3 rounded-xl border border-primary bg-[#EEF5F7] p-3">
      <p className="text-sm font-semibold">{ev.series ? `מ-${dm(ev.day)} והלאה` : "טיפול קבוע מהתאריך הזה"}</p>
      <div className="grid grid-cols-2 gap-2">
        <label className={label}>
          מתאריך
          <input type="date" name="date" required defaultValue={ev.day} className={field} />
        </label>
        <label className={label}>
          שעה
          <input type="time" name="time" required step={300} defaultValue={ev.time} className={field} />
        </label>
      </div>
      <RepeatFields defaultRepeat="1" />
      <p className="text-[12px] text-muted">
        הטיפולים {ev.series ? "הקבועים" : ""} מ-{dm(ev.day)} והלאה יוחלפו בלו״ז החדש. הטיפולים שלפני כן לא משתנים.
      </p>
      {state?.error && <p role="alert" className="rounded-lg bg-alert-bg px-3 py-2 text-sm text-alert-ink">{state.error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className="min-h-11 flex-1 rounded-lg bg-primary font-semibold text-white disabled:opacity-60">
          {pending ? "שומר…" : "שמירה"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="min-h-11 rounded-lg border border-field bg-white px-4">
          ביטול
        </button>
      </div>
    </form>
  );
}
