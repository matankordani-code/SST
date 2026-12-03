"use server";

import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { after } from "next/server";
import { notifyCancelled, notifyMoved, sessionContact } from "@/lib/session-mail";
import { createClient } from "@/lib/supabase/server";
import { isSessionStatus, type SessionStatus } from "@/lib/sessions";
import { addDays, dayKey, israelToUtc, isDayKey, weekStart } from "@/lib/time";

export type FormState = { error?: string; ok?: boolean } | undefined;

function text(fd: FormData, key: string) {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
}

const TIME_RE = /^\d{2}:\d{2}$/;
const WEEKS_AHEAD = 12;

// "0" = once, "1" = every week, "2" = every 2 weeks ("on" from older forms = every week).
function repeatOf(fd: FormData): number {
  const v = text(fd, "repeat");
  if (v === "on") return 1;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 4 ? n : 0;
}

// The dates of a recurring series: from the first date, every N weeks, up to
// 12 weeks ahead (the night job books further) and not after the end date.
function seriesDays(first: string, every: number, until: string | null): string[] {
  const horizon = addDays(dayKey(new Date()), WEEKS_AHEAD * 7);
  const days: string[] = [];
  for (let d = first; d <= horizon && (!until || d <= until) && days.length < 60; d = addDays(d, 7 * every)) days.push(d);
  if (days.length === 0) days.push(first);
  return days;
}

export async function createSessionAction(_: FormState, fd: FormData): Promise<FormState> {
  const clientId = text(fd, "client_id");
  const date = text(fd, "date");
  const time = text(fd, "time");
  const duration = Number(text(fd, "duration_min") || 60);
  const every = repeatOf(fd);
  const until = isDayKey(text(fd, "until")) ? text(fd, "until") : null;

  if (!clientId) return { error: "בחר מטופל." };
  if (!isDayKey(date) || !TIME_RE.test(time)) return { error: "תאריך או שעה לא תקינים." };
  if (!Number.isInteger(duration) || duration < 15 || duration > 240)
    return { error: "משך המפגש צריך להיות בין 15 ל-240 דקות." };
  if (until && until < date) return { error: "תאריך הסיום לפני התאריך הראשון." };

  const days = every ? seriesDays(date, every, until) : [date];
  const seriesId = every ? crypto.randomUUID() : null;
  const rows = days.map((d) => ({
    client_id: clientId,
    starts_at: israelToUtc(d, time).toISOString(),
    duration_min: duration,
    series_id: seriesId,
  }));

  const supabase = await createClient();
  if (seriesId) await supabase.rpc("save_session_series", { p_id: seriesId, p_client: clientId, p_interval: every, p_ends_on: until });
  // therapist_id and price are filled by a DB trigger from the client.
  const { error } = await supabase.from("sessions").insert(rows as never);
  if (error) return { error: "הקביעה נכשלה. ודא שהמטופל שייך לך ונסה שוב." };

  // Booked from a calendar board: stay on the same screen.
  if (fd.get("stay") === "1") {
    refresh();
    return { ok: true };
  }
  redirect(`/calendar?week=${weekStart(date)}`);
}

export async function reportAction(sessionId: string, status: SessionStatus) {
  if (!isSessionStatus(status)) return;
  const supabase = await createClient();
  const cancelling = status === "cancelled_ontime" || status === "cancelled_late";
  // A planned session that is now cancelled: tell the payer (after the response is sent).
  const { data: changed } = await supabase
    .from("sessions")
    .update({ status })
    .eq("id", sessionId)
    .neq("status", status)
    .select("id")
    .maybeSingle();
  if (changed && cancelling) {
    const contact = await sessionContact(supabase, sessionId);
    if (contact && new Date(contact.startsAt) > new Date()) after(() => notifyCancelled(contact));
  }
  refresh();
}

export async function saveSummaryAction(sessionId: string, fd: FormData) {
  const did = text(fd, "did");
  if (!did) return;
  const moodRaw = Number(text(fd, "mood"));
  const mood = Number.isInteger(moodRaw) && moodRaw >= 1 && moodRaw <= 5 ? moodRaw : null;

  const supabase = await createClient();
  await supabase.from("session_summaries").upsert({
    session_id: sessionId,
    did,
    mood,
    next_goal: text(fd, "next_goal") || null,
    updated_at: new Date().toISOString(),
  });
  // Writing a summary means the session took place.
  await supabase.from("sessions").update({ status: "held" }).eq("id", sessionId).eq("status", "planned");
  refresh();
}

export async function moveSessionAction(sessionId: string, fd: FormData) {
  const date = text(fd, "date");
  const time = text(fd, "time");
  if (!isDayKey(date) || !TIME_RE.test(time)) return;
  const supabase = await createClient();
  const startsAt = israelToUtc(date, time).toISOString();
  const { data: moved } = await supabase
    .from("sessions")
    .update({ starts_at: startsAt })
    .eq("id", sessionId)
    .eq("status", "planned")
    .neq("starts_at", startsAt)
    .select("id")
    .maybeSingle();
  if (moved) {
    const contact = await sessionContact(supabase, sessionId);
    after(() => notifyMoved(contact));
  }
  refresh();
}

export async function deleteSessionAction(
  sessionId: string,
  seriesId: string | null,
  startsAt: string,
  scope: "one" | "series",
) {
  const supabase = await createClient();
  // Read who to tell before the row is gone.
  const contact = await sessionContact(supabase, sessionId);
  let deleted: { id: string }[] | null;
  if (scope === "series" && seriesId) {
    ({ data: deleted } = await supabase
      .from("sessions")
      .delete()
      .eq("series_id", seriesId)
      .eq("status", "planned")
      .gte("starts_at", startsAt)
      .select("id"));
  } else {
    ({ data: deleted } = await supabase.from("sessions").delete().eq("id", sessionId).eq("status", "planned").select("id"));
  }
  const count = deleted?.length ?? 0;
  if (count > 0 && contact && new Date(contact.startsAt) > new Date()) after(() => notifyCancelled(contact, count));
  redirect("/calendar");
}

// Calendar board: remove one planned session and stay on the screen.
// The payer is told by email, as with any cancellation.
export async function removeSessionAction(sessionId: string) {
  const supabase = await createClient();
  const contact = await sessionContact(supabase, sessionId);
  const { data: deleted } = await supabase.from("sessions").delete().eq("id", sessionId).eq("status", "planned").select("id");
  if ((deleted?.length ?? 0) > 0 && contact && new Date(contact.startsAt) > new Date()) after(() => notifyCancelled(contact, 1));
  refresh();
}

// Calendar board: a client stops coming. Removes this planned session and every
// later planned one in its weekly series, and stays on the screen. Stopping the
// series also stops the nightly top-up (it only extends series with a future session).
export async function removeSeriesFromAction(sessionId: string) {
  const supabase = await createClient();
  const { data: s } = await supabase.from("sessions").select("series_id, starts_at").eq("id", sessionId).maybeSingle();
  if (!s?.series_id) return removeSessionAction(sessionId);
  const contact = await sessionContact(supabase, sessionId);
  const { data: deleted } = await supabase
    .from("sessions")
    .delete()
    .eq("series_id", s.series_id)
    .eq("status", "planned")
    .gte("starts_at", s.starts_at)
    .select("id");
  const count = deleted?.length ?? 0;
  if (count > 0 && contact && new Date(contact.startsAt) > new Date()) after(() => notifyCancelled(contact, count));
  refresh();
}

// Calendar board, like "this and following events": from this session on, the
// client comes on a new day/time (and repeat). Later planned sessions of the
// series are removed and a new series starts on the new date.
export async function changeSeriesFromAction(sessionId: string, _: FormState, fd: FormData): Promise<FormState> {
  const date = text(fd, "date");
  const time = text(fd, "time");
  const every = Math.max(1, repeatOf(fd));
  const until = isDayKey(text(fd, "until")) ? text(fd, "until") : null;
  if (!isDayKey(date) || !TIME_RE.test(time)) return { error: "תאריך או שעה לא תקינים." };
  if (until && until < date) return { error: "תאריך הסיום לפני התאריך החדש." };

  const supabase = await createClient();
  const { data: s } = await supabase
    .from("sessions")
    .select("client_id, series_id, starts_at, duration_min")
    .eq("id", sessionId)
    .maybeSingle();
  if (!s) return { error: "הטיפול לא נמצא." };

  // Remove this one and the later planned ones in the series.
  const del = supabase.from("sessions").delete().eq("status", "planned").gte("starts_at", s.starts_at);
  await (s.series_id ? del.eq("series_id", s.series_id) : del.eq("id", sessionId));

  const seriesId = crypto.randomUUID();
  await supabase.rpc("save_session_series", { p_id: seriesId, p_client: s.client_id, p_interval: every, p_ends_on: until });
  const rows = seriesDays(date, every, until).map((d) => ({
    client_id: s.client_id,
    starts_at: israelToUtc(d, time).toISOString(),
    duration_min: s.duration_min,
    series_id: seriesId,
  }));
  const { error } = await supabase.from("sessions").insert(rows as never);
  if (error) return { error: "השינוי נכשל. נסה שוב." };
  refresh();
  return { ok: true };
}

export async function addCardAction(clientId: string, fd: FormData) {
  const size = Number(text(fd, "size"));
  const amount = Number(text(fd, "amount_paid"));
  const date = text(fd, "purchased_on");
  if (![4, 10].includes(size) || !Number.isInteger(amount) || amount < 0 || !isDayKey(date)) return;

  const supabase = await createClient();
  await supabase.from("punch_cards").insert({
    client_id: clientId,
    size,
    amount_paid: amount,
    purchased_on: date,
    paid_note: text(fd, "paid_note") || null,
  });
  refresh();
}
