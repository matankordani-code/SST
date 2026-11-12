import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { DEMO_USERS, demoEnabled, ensureDemoData, isDemoRole } from "@/lib/demo";

// Test environment only: sign in as a demo user with one click (no email code).
// Off in production and against the real database (see lib/demo.ts).
export async function POST(request: NextRequest) {
  if (!demoEnabled() || !adminConfigured()) return new NextResponse("Not found", { status: 404 });
  const { origin } = request.nextUrl;
  const role = (await request.formData()).get("role");
  if (!isDemoRole(role)) return NextResponse.redirect(`${origin}/login`, { status: 303 });

  const admin = createAdminClient();
  try {
    await ensureDemoData(admin);
  } catch (e) {
    console.error("demo seed failed", e);
    return NextResponse.redirect(`${origin}/login?demo=error`, { status: 303 });
  }

  const { data: link } = await admin.auth.admin.generateLink({ type: "magiclink", email: DEMO_USERS[role].email });
  const tokenHash = link?.properties?.hashed_token;
  if (!tokenHash) return NextResponse.redirect(`${origin}/login?demo=error`, { status: 303 });

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: "email" });
  if (error) return NextResponse.redirect(`${origin}/login?demo=error`, { status: 303 });
  return NextResponse.redirect(`${origin}/`, { status: 303 });
}
