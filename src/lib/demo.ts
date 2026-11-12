import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// Test environment only: demo users with made-up data, and a one-click login
// without an email code. Three locks, all required:
//   1. DEMO_MODE=1 (set only on Vercel's Preview environment),
//   2. not Vercel production,
//   3. not the real database (the production project is refused by name).
const PRODUCTION_PROJECT = "xuznemkxglbrbfustzco";

export function demoEnabled(): boolean {
  return (
    process.env.DEMO_MODE === "1" &&
    process.env.VERCEL_ENV !== "production" &&
    !(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").includes(PRODUCTION_PROJECT)
  );
}

export type DemoRole = "owner" | "therapist" | "client" | "member";

export const DEMO_USERS: Record<DemoRole, { email: string; name: string; label: string }> = {
  owner: { email: "owner@demo.sst.test", name: "דנה בעלים (דמו)", label: "בעלים" },
  therapist: { email: "therapist@demo.sst.test", name: "יואב מטפל (דמו)", label: "מטפל" },
  client: { email: "parent@demo.sst.test", name: "מיכל הורה (דמו)", label: "הורה / מטופל" },
  member: { email: "member@demo.sst.test", name: "רון מנוי (דמו)", label: "מנוי מועדון" },
};

export function isDemoRole(v: unknown): v is DemoRole {
  return typeof v === "string" && v in DEMO_USERS;
}

const day = (offset: number, time: string) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(d);
  // Israel is UTC+2/+3; +02:00 is close enough for demo data.
  return new Date(`${ymd}T${time}:00+02:00`).toISOString();
};

// Creates the demo users and data once. Safe to call on every demo login.
export async function ensureDemoData(admin: SupabaseClient): Promise<void> {
  const { data: existing } = await admin.from("profiles").select("id").eq("email", DEMO_USERS.owner.email).maybeSingle();
  if (existing) return;

  // ---- users (no email is sent: confirmed on creation) ----
  const ids = {} as Record<DemoRole, string>;
  for (const role of Object.keys(DEMO_USERS) as DemoRole[]) {
    const u = DEMO_USERS[role];
    const { data, error } = await admin.auth.admin.createUser({ email: u.email, email_confirm: true, user_metadata: { full_name: u.name } });
    let id = data?.user?.id;
    if (error || !id) {
      const { data: list } = await admin.auth.admin.listUsers({ perPage: 200 });
      id = list?.users.find((x) => x.email === u.email)?.id;
    }
    if (!id) throw new Error(`demo user ${role} could not be created`);
    ids[role] = id;
    await admin.from("profiles").upsert({ id, email: u.email, full_name: u.name, role });
  }

  // ---- therapists ----
  const { data: tOwner } = await admin
    .from("therapists")
    .upsert({ profile_id: ids.owner, display_name: "דנה", split: "full" }, { onConflict: "profile_id" })
    .select("id")
    .single();
  const { data: tYoav } = await admin
    .from("therapists")
    .upsert({ profile_id: ids.therapist, display_name: "יואב", split: "split_260_90" }, { onConflict: "profile_id" })
    .select("id")
    .single();
  const { data: tShir } = await admin.from("therapists").insert({ display_name: "שיר (ללא משתמש)", split: "split_260_90" }).select("id").single();
  const T = { owner: tOwner!.id as string, yoav: tYoav!.id as string, shir: tShir!.id as string };

  // ---- payers (parents) ----
  const { data: payers } = await admin
    .from("payers")
    .insert([
      { full_name: "מיכל הורה (דמו)", phone: "050-0000001", email: DEMO_USERS.client.email },
      { full_name: "אבי לוי", phone: "050-0000002", email: "avi@demo.sst.test" },
    ])
    .select("id");
  const P = (payers ?? []).map((p) => p.id as string);

  // ---- clients ----
  const clientRows = [
    { full_name: "נועה כהן", age: 12, therapist_id: T.yoav, payer_id: P[0], rate: 350, payment_method: "card10" },
    { full_name: "איתי כהן", age: 9, therapist_id: T.yoav, payer_id: P[0], rate: 350, payment_method: "single" },
    { full_name: "עומר לוי", age: 15, therapist_id: T.yoav, payer_id: P[1], rate: 350, payment_method: "card4" },
    { full_name: "שרון אברהם", age: 34, therapist_id: T.owner, phone: "050-0000003", email: "sharon@demo.sst.test", rate: 400, payment_method: "single" },
    { full_name: "גיל מזרחי", age: 41, therapist_id: T.owner, phone: "050-0000004", email: "gil@demo.sst.test", rate: 400, payment_method: "card10" },
    { full_name: "תמר דוד", age: 11, therapist_id: T.shir, payer_id: P[1], rate: 350, payment_method: "single" },
  ];
  const { data: clients } = await admin.from("clients").insert(clientRows).select("id, full_name, therapist_id, payment_method, rate");
  const C = (clients ?? []) as { id: string; full_name: string; therapist_id: string; payment_method: string; rate: number }[];
  await admin.from("client_files").insert(
    C.map((c) => ({ client_id: c.id, goal: "חיזוק ביטחון עצמי וויסות רגשי (דמו)", intro: "נתונים פיקטיביים לבדיקה." })),
  );

  // ---- punch cards ----
  const cardClients = C.filter((c) => c.payment_method !== "single");
  await admin.from("punch_cards").insert(
    cardClients.map((c) => ({
      client_id: c.id,
      size: c.payment_method === "card4" ? 4 : 10,
      amount_paid: c.payment_method === "card4" ? 1360 : 3200,
      purchased_on: day(-20, "10:00").slice(0, 10),
      paid_note: "דמו",
    })),
  );

  // ---- sessions: past (held / late cancel), today, upcoming, and one not reported ----
  const sessions: { client_id: string; starts_at: string; status: string }[] = [];
  C.forEach((c, i) => {
    for (const w of [-21, -14, -7]) sessions.push({ client_id: c.id, starts_at: day(w + (i % 3), `${10 + i}:00`), status: "held" });
    sessions.push({ client_id: c.id, starts_at: day(7 + (i % 3), `${10 + i}:00`), status: "planned" });
  });
  sessions.push({ client_id: C[0].id, starts_at: day(0, "16:00"), status: "planned" });
  sessions.push({ client_id: C[2].id, starts_at: day(0, "17:30"), status: "planned" });
  sessions.push({ client_id: C[1].id, starts_at: day(-1, "15:00"), status: "planned" }); // waiting for a report
  sessions.push({ client_id: C[3].id, starts_at: day(-3, "12:00"), status: "cancelled_late" });
  const { data: sRows } = await admin.from("sessions").insert(sessions).select("id, client_id, status, starts_at");
  const held = ((sRows ?? []) as { id: string; status: string }[]).filter((s) => s.status === "held");
  await admin.from("session_summaries").insert(
    held.map((s, i) => ({
      session_id: s.id,
      did: ["עבדנו על נשימה וכניסה רגועה למים.", "תרגלנו עמידה על הגלשן, הצלחה פעמיים.", "שיחה על השבוע בבית הספר, משחק שיתופי."][i % 3],
      mood: [3, 4, 5, 4][i % 4],
      next_goal: "להמשיך לחזק ביטחון במים",
    })),
  );

  // ---- payments: some singles paid, one open balance ----
  const singles = C.filter((c) => c.payment_method === "single");
  await admin.from("payments").insert(
    singles.slice(0, 2).map((c) => ({ client_id: c.id, kind: "single", amount: c.rate * 2, source: "manual", paid_at: day(-6, "12:00"), note: "ביט (דמו)" })),
  );

  // ---- a signed health declaration for one client ----
  await admin.from("declarations").insert({
    client_id: C[3].id,
    kind: "health",
    form: "adult",
    token_hash: "demo",
    text_snapshot: "הצהרת בריאות (דמו)",
    status: "signed",
    signer_name: "שרון אברהם",
    signed_at: day(-10, "09:00"),
    details: { first_name: "שרון", last_name: "אברהם", phone: "050-0000003" },
    marketing_ok: false,
  });

  // ---- club: a member with registrations ----
  const { data: member } = await admin
    .from("members")
    .insert({ profile_id: ids.member, full_name: DEMO_USERS.member.name, email: DEMO_USERS.member.email, phone: "050-0000005" })
    .select("id")
    .single();
  const { data: trainings } = await admin
    .from("trainings")
    .insert([
      { name: "גלישה בוקר", weekday: 0, start_time: "07:00", coach: "יואב", capacity: 8 },
      { name: "כושר חוף", weekday: 2, start_time: "18:00", coach: "שיר", capacity: 12 },
      { name: "גלישה מתקדמים", weekday: 4, start_time: "07:00", coach: "יואב", capacity: 6 },
    ])
    .select("id");
  if (member && trainings?.length) {
    const regs = [-14, -7].flatMap((w) =>
      trainings.slice(0, 2).map((t, i) => ({ training_id: t.id, member_id: member.id, on_date: day(w + i * 2, "07:00").slice(0, 10), status: "registered", attended: true })),
    );
    await admin.from("registrations").insert(regs);
  }
}
