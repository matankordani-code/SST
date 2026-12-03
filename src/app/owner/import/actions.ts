"use server";

import { requirePerm } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { CARD_PRICE, CLIENT_SELECT, isPaymentMethod, type ClientRow } from "@/lib/clients";
import type { ImportRow } from "@/lib/import-parse";
import type { PilotRow } from "@/lib/pilot-parse";
import { addDays, dayKey, israelToUtc } from "@/lib/time";

export type ImportResult = { created: number; skipped: string[]; failed: string[] };

export type PilotResult = { created: string[]; updated: string[]; scheduled: number; deactivated: number; failed: string[] };

const WEEKS_AHEAD = 12;

// Pilot template: creates new clients and completes existing ones (matched by
// name, for this therapist), sets the current punch card, replaces future
// planned sessions with the weekly slot (12 weeks ahead), and moves the
// clients the owner ticked to "not active". No email is sent.
export async function importPilotAction(therapistId: string, rows: PilotRow[], deactivateIds: string[]): Promise<PilotResult> {
  await requirePerm("staff", 2);
  const supabase = await createClient();
  const today = dayKey(new Date());
  const now = new Date();

  const { data: existingData } = await supabase.from("clients").select(CLIENT_SELECT).eq("therapist_id", therapistId);
  const existing = new Map(((existingData ?? []) as unknown as ClientRow[]).map((c) => [c.full_name.trim(), c]));

  const result: PilotResult = { created: [], updated: [], scheduled: 0, deactivated: 0, failed: [] };
  const cleared = new Set<string>(); // clients whose future sessions were already replaced
  const done = new Set<string>(); // clients already created/updated (a second row = a second weekly slot)

  for (const r of rows) {
    const name = r.name.trim();
    if (!r.include || !name) continue;
    const old = existing.get(name);
    let id = old?.id ?? "";

    if (!done.has(name)) {
      const payerOther = r.payer.trim() !== "";
      if (old) {
        const { error } = await supabase.rpc("update_client", {
          p_client_id: old.id,
          p_full_name: name,
          p_phone: payerOther ? (old.phone ?? "") : r.phone,
          p_email: payerOther ? (old.email ?? "") : r.email || (old.email ?? ""),
          p_age: r.age ?? old.age,
          p_planned_sessions: old.planned_sessions,
          p_payment_method: r.method,
          p_rate: r.rate,
          p_payer_other: payerOther,
          p_payer_name: r.payer.trim(),
          p_payer_phone: payerOther ? r.phone : "",
          p_payer_email: payerOther ? r.email || (old.payer?.email ?? "") : "",
        });
        if (error) {
          result.failed.push(name);
          continue;
        }
        if (!old.is_active) await supabase.from("clients").update({ is_active: true }).eq("id", old.id);
        result.updated.push(name);
      } else {
        const { data: newId, error } = await supabase.rpc("create_client", {
          p_full_name: name,
          p_phone: payerOther ? "" : r.phone,
          p_email: payerOther ? "" : r.email,
          p_age: r.age,
          p_planned_sessions: null,
          p_payment_method: r.method,
          p_rate: r.rate,
          p_goal: "",
          p_intro: r.note,
          p_payer_name: r.payer.trim(),
          p_payer_phone: payerOther ? r.phone : "",
          p_payer_email: payerOther ? r.email : "",
          p_therapist_id: therapistId,
        });
        if (error || !newId) {
          result.failed.push(name);
          continue;
        }
        id = newId as string;
        existing.set(name, { id } as ClientRow);
        result.created.push(name);
      }

      if (r.method !== "single") {
        const size = r.method === "card4" ? 4 : 10;
        await supabase.rpc("reset_client_card", {
          p_client_id: id,
          p_size: size,
          p_used: r.renewed ? 0 : r.used,
          p_amount: r.rate * size,
          p_purchased: today,
          // A card renewed today is real income; an imported running card is not.
          p_note: r.renewed ? "חידוש כרטיסייה" : "ייבוא מהאקסל",
        });
      }
      done.add(name);
    }
    id = existing.get(name)?.id ?? id;

    // Weekly slot: replace this client's future planned sessions (once), then book 12 weeks.
    if (r.weekday !== null && r.time) {
      if (!cleared.has(id)) {
        await supabase.from("sessions").delete().eq("client_id", id).eq("status", "planned").gte("starts_at", now.toISOString());
        cleared.add(id);
      }
      let first = r.start < today ? today : r.start;
      while (new Date(`${first}T12:00:00Z`).getUTCDay() !== r.weekday) first = addDays(first, 1);
      if (israelToUtc(first, r.time) <= now) first = addDays(first, 7);
      const seriesId = crypto.randomUUID();
      const sessions = Array.from({ length: WEEKS_AHEAD }, (_, i) => ({
        client_id: id,
        starts_at: israelToUtc(addDays(first, i * 7), r.time).toISOString(),
        duration_min: r.duration,
        series_id: seriesId,
      }));
      const { error } = await supabase.from("sessions").insert(sessions as never);
      if (!error) result.scheduled += sessions.length;
      else result.failed.push(`${name} (יומן)`);
    }
  }

  if (deactivateIds.length) {
    await supabase.from("sessions").delete().in("client_id", deactivateIds).eq("status", "planned").gte("starts_at", now.toISOString());
    const { data } = await supabase.from("clients").update({ is_active: false }).in("id", deactivateIds).select("id");
    result.deactivated = data?.length ?? 0;
  }
  return result;
}

// Creates clients (+ payer + current punch card) from the previewed rows.
export async function importClientsAction(therapistId: string, rows: ImportRow[]): Promise<ImportResult> {
  await requirePerm("staff", 2);
  const supabase = await createClient();

  const { data: existing } = await supabase.from("clients").select("full_name").eq("therapist_id", therapistId);
  const taken = new Set((existing ?? []).map((c) => c.full_name.trim()));

  const result: ImportResult = { created: 0, skipped: [], failed: [] };
  for (const r of rows) {
    if (!r.include || !r.name.trim()) continue;
    if (taken.has(r.name.trim())) {
      result.skipped.push(r.name);
      continue;
    }
    const method = isPaymentMethod(r.method) ? r.method : "single";
    const { data: id, error } = await supabase.rpc("create_client", {
      p_full_name: r.name,
      p_phone: "",
      p_email: "",
      p_age: null,
      p_planned_sessions: null,
      p_payment_method: method,
      p_rate: Number.isInteger(r.rate) && r.rate > 0 ? r.rate : 350,
      p_goal: "",
      p_intro: "",
      p_payer_name: r.payer,
      p_payer_phone: "",
      p_payer_email: "",
      p_therapist_id: therapistId,
    });
    if (error || !id) {
      result.failed.push(r.name);
      continue;
    }
    if (method !== "single") {
      const size = method === "card4" ? 4 : 10;
      await supabase.from("punch_cards").insert({
        client_id: id,
        size,
        amount_paid: CARD_PRICE[method],
        purchased_on: dayKey(new Date()),
        paid_note: "ייבוא מהאקסל",
        used_offset: Math.max(0, Math.min(size, Math.round(r.used) || 0)),
      });
    }
    taken.add(r.name.trim());
    result.created++;
  }
  return result;
}
