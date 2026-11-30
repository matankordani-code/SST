import Link from "next/link";
import type { Profile } from "@/lib/auth";
import { ROLE_INFO } from "@/lib/roles";
import { navFor } from "@/lib/nav";
import { ViewBanner, ViewSwitcher } from "@/components/view-switcher";
import { LiveRefresh } from "@/components/live-refresh";
import { NavIcon } from "@/components/nav-icon";

const TZ = "Asia/Jerusalem";

function greeting(now: Date) {
  const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hour12: false }).format(now));
  if (h >= 5 && h < 12) return "בוקר טוב";
  if (h >= 12 && h < 17) return "צהריים טובים";
  if (h >= 17 && h < 22) return "ערב טוב";
  return "לילה טוב";
}

const today = (now: Date) =>
  new Intl.DateTimeFormat("he-IL", { timeZone: TZ, weekday: "long", day: "numeric", month: "numeric", year: "numeric" }).format(now);

// The frame of every signed-in screen: a side menu with icons (on the right),
// and on phones a top bar with the main tabs and "עוד" for the rest.
export function AppShell({
  profile,
  active,
  greet = false,
  children,
}: {
  profile: Profile;
  // href of the current tab, to highlight it
  active?: string;
  // Dashboards open with "בוקר טוב, …" and today's date.
  greet?: boolean;
  children: React.ReactNode;
}) {
  const name = profile.viewAs?.name ?? (profile.full_name || profile.email || "");
  const roleLabel = profile.role ? ROLE_INFO[profile.role].label : "ללא תפקיד";
  const tabs = navFor(profile);
  const now = new Date();

  // Desktop: every tab in the side menu.
  const menu = (
    <nav aria-label="ניווט" className="hidden flex-col gap-1 lg:flex">
      {tabs.map((t) => {
        const isActive = t.href === active;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={isActive ? "page" : undefined}
            className={
              "flex min-h-11 items-center gap-3 whitespace-nowrap rounded-xl px-3 text-[15px] font-medium transition-colors " +
              (isActive ? "bg-primary text-white shadow-soft" : "text-ink hover:bg-ocean/10")
            }
          >
            <NavIcon href={t.href} />
            {t.label}
          </Link>
        );
      })}
    </nav>
  );

  // Phone: the main tabs in one row (underlined, as in the prototype), and
  // "עוד" opens the rest. The key closes "עוד" again after moving screen.
  const main = tabs.length > 5 ? tabs.slice(0, 4) : tabs;
  const more = tabs.length > 5 ? tabs.slice(4) : [];
  const moreActive = more.find((t) => t.href === active);
  const phoneTab = (isActive: boolean) =>
    "flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 border-b-[3px] px-1 text-[12px] leading-tight " +
    (isActive ? "border-primary font-semibold text-primary" : "border-transparent text-muted");
  const phoneMenu = (
    <nav aria-label="ניווט" className="relative -mx-4 -mb-4 flex border-t border-line px-2 lg:hidden">
      {main.map((t) => (
        <Link key={t.href} href={t.href} aria-current={t.href === active ? "page" : undefined} className={phoneTab(t.href === active)}>
          <NavIcon href={t.href} className="size-5" />
          <span className="max-w-full truncate">{t.label}</span>
        </Link>
      ))}
      {more.length > 0 && (
        <details key={active ?? ""} className="group flex min-w-0 flex-1">
          <summary className={phoneTab(!!moreActive) + " h-full w-full cursor-pointer list-none [&::-webkit-details-marker]:hidden"}>
            <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" aria-hidden="true">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
            <span className="max-w-full truncate">{moreActive ? moreActive.label : "עוד"}</span>
          </summary>
          <div className="absolute inset-x-2 top-full z-30 mt-1 grid grid-cols-2 gap-2 rounded-2xl border border-line bg-card p-3 shadow-soft">
            {more.map((t) => (
              <Link
                key={t.href}
                href={t.href}
                aria-current={t.href === active ? "page" : undefined}
                className={
                  "flex min-h-12 items-center gap-2.5 rounded-xl px-3 text-[15px] font-medium " +
                  (t.href === active ? "bg-primary text-white" : "bg-sand text-ink")
                }
              >
                <NavIcon href={t.href} className="size-5 shrink-0" />
                {t.label}
              </Link>
            ))}
          </div>
        </details>
      )}
    </nav>
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[248px_1fr]">
      {/* Side menu (desktop) / top bar (phone) */}
      <aside className="relative z-20 flex flex-col gap-4 border-b border-line lg:overflow-hidden bg-gradient-to-b from-[#F6F0E3] to-[#EEE4CF] px-4 py-4 lg:sticky lg:top-0 lg:h-screen lg:border-e lg:border-b-0 lg:py-6">
        <div className="flex items-center justify-between gap-3">
          <Link href="/" className="flex items-center gap-2.5 px-1">
            <span className="grid size-10 place-items-center rounded-xl bg-primary shadow-soft" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24">
                <path d="M2 15c2.5-3 5-3 7.5 0s5 3 7.5 0 3.5-2.5 5-2.5" fill="none" stroke="#F3ECDC" strokeWidth="2.2" strokeLinecap="round" />
                <circle cx="16" cy="7" r="3" fill="#CCB89E" />
              </svg>
            </span>
            <span className="leading-tight">
              <bdi dir="ltr" className="block text-lg font-bold text-primary">
                SST™
              </bdi>
              <span className="text-[12px] text-muted">מערכת המרכז</span>
            </span>
          </Link>
          {/* Phone: account actions next to the logo */}
          <div className="flex items-center gap-2 lg:hidden">
            <Link href="/account" className="grid size-10 place-items-center rounded-xl border border-line bg-card text-primary" aria-label="הסיסמה שלי">
              <NavIcon href="/owner/permissions" />
            </Link>
            <form action="/auth/signout" method="post">
              <button type="submit" className="min-h-10 rounded-xl border border-line bg-card px-3 text-sm">
                יציאה
              </button>
            </form>
          </div>
        </div>

        {tabs.length > 0 && menu}
        {tabs.length > 0 && phoneMenu}

        {/* Desktop: sea decoration and the signed-in user */}
        <svg className="pointer-events-none absolute inset-x-0 bottom-0 hidden h-32 w-full lg:block" viewBox="0 0 248 128" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 74 C42 56 84 92 126 74 S210 56 248 70 V128 H0Z" fill="#CCB89E" opacity=".35" />
          <path d="M0 96 C52 80 94 110 146 94 S220 84 248 92 V128 H0Z" fill="#2F7B96" opacity=".18" />
        </svg>
        <div className="relative mt-auto hidden flex-col gap-2 rounded-2xl bg-card p-3 shadow-soft lg:flex">
          <div className="flex items-center gap-2.5">
            <span className="grid size-9 place-items-center rounded-full bg-beach font-bold text-primary" aria-hidden="true">
              {name.trim().charAt(0)}
            </span>
            <span className="min-w-0 leading-tight">
              <strong className="block truncate text-primary">{name}</strong>
              <span className="text-[12px] text-muted">{profile.viewAs ? `תצוגה · ${roleLabel}` : roleLabel}</span>
            </span>
          </div>
          <div className="flex gap-2">
            <Link href="/account" className="flex min-h-9 flex-1 items-center justify-center rounded-lg border border-line text-[13px] hover:bg-sand">
              הסיסמה שלי
            </Link>
            <form action="/auth/signout" method="post" className="flex-1">
              <button type="submit" className="min-h-9 w-full rounded-lg border border-line text-[13px] hover:bg-sand">
                התנתקות
              </button>
            </form>
          </div>
        </div>
      </aside>

      <main className="min-w-0 px-4 pt-5 pb-16 lg:px-8 lg:pt-7">
        <div className="mx-auto flex max-w-[1200px] flex-col gap-5">
          {(greet || profile.realRole === "owner") && (
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              {greet && (
                <div>
                  <h1 className="text-2xl font-bold text-primary lg:text-[28px]">
                    {greeting(now)}, {name.split(" ")[0]}
                  </h1>
                  <p className="text-muted">{today(now)} · זה מה שקורה היום.</p>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {profile.realRole === "owner" && <ViewSwitcher profile={profile} />}
                {!greet && (
                  <span className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-line bg-card px-3.5 text-sm font-medium text-primary shadow-soft">
                    <NavIcon href="/calendar" className="size-4" />
                    {today(now)}
                  </span>
                )}
              </div>
            </div>
          )}

          <ViewBanner profile={profile} />
          <LiveRefresh />

          {profile.viewAs ? (
            // View only: every field and button on the screen is disabled. Links still work.
            <fieldset disabled className="contents">
              {children}
            </fieldset>
          ) : (
            children
          )}
        </div>
      </main>
    </div>
  );
}

export function Card({
  title,
  children,
  actions,
}: {
  title?: React.ReactNode;
  children: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-card p-5 shadow-soft">
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {title && <h2 className="text-lg font-semibold text-primary">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}
