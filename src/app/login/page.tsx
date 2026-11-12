import { Suspense } from "react";
import { cookies } from "next/headers";
import { DEVICE_COOKIE } from "@/lib/supabase/admin";
import { LoginForm } from "./login-form";
import { DEMO_USERS, demoEnabled, type DemoRole } from "@/lib/demo";

const NOTICES: Record<string, string> = {
  expired: "הכניסה המהירה כבר לא פעילה במכשיר הזה. היכנס רגיל, ואפשר לאשר את המכשיר מחדש ב\"הסיסמה שלי\".",
  off: "הכניסה המהירה עוד לא הופעלה בשרת. היכנס רגיל בינתיים.",
  error: "הכניסה המהירה נכשלה. נסה שוב, או היכנס רגיל.",
};

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <Suspense fallback={<LoginForm quick={false} />}>
      <WithDevice searchParams={searchParams} />
    </Suspense>
  );
}

// Shows the "כניסה מהירה" button only on a device the owner approved.
async function WithDevice({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [jar, sp] = await Promise.all([cookies(), searchParams]);
  const reason = typeof sp.device === "string" ? sp.device : undefined;
  const demoError = sp.demo === "error";
  return (
    <>
      <LoginForm quick={jar.has(DEVICE_COOKIE) && reason !== "expired"} notice={reason ? NOTICES[reason] : undefined} />
      {demoEnabled() && <DemoPanel error={demoError} />}
    </>
  );
}

// Test environment only: one-click login as a demo user (made-up data).
function DemoPanel({ error }: { error: boolean }) {
  return (
    <section
      aria-label="כניסת דמו"
      className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-card px-4 py-3 shadow-soft"
      style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}
    >
      <div className="mx-auto flex max-w-xl flex-col gap-2">
        <p className="text-[13px] text-muted">
          <strong className="text-primary">סביבת בדיקה</strong> · נתונים פיקטיביים בלבד. כניסה בלחיצה, בלי קוד:
        </p>
        {error && <p className="text-[13px] text-alert-ink">כניסת הדמו נכשלה. נסה שוב.</p>}
        <div className="flex flex-wrap gap-2">
          {(Object.keys(DEMO_USERS) as DemoRole[]).map((role) => (
            <form key={role} action="/auth/demo" method="post">
              <input type="hidden" name="role" value={role} />
              <button type="submit" className="min-h-10 rounded-xl border border-primary bg-white px-3.5 text-sm font-medium text-primary hover:bg-sand">
                {DEMO_USERS[role].label}
              </button>
            </form>
          ))}
        </div>
      </div>
    </section>
  );
}
