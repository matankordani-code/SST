import { Suspense } from "react";
import Link from "next/link";
import { requirePerm } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { Loading } from "@/components/loading";
import { CalendarBoard } from "@/components/calendar-board";
import { dayKey } from "@/lib/time";

// The full calendar screen: the same board as on the dashboards.
export default function CalendarPage({ searchParams }: PageProps<"/calendar">) {
  return (
    <Suspense fallback={<Loading />}>
      <Content searchParams={searchParams} />
    </Suspense>
  );
}

async function Content({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const profile = await requirePerm("calendar");
  return (
    <AppShell profile={profile} active="/calendar">
      <div className="flex justify-end">
        <Link
          href={`/sessions/new?date=${dayKey(new Date())}`}
          className="flex min-h-11 items-center rounded-lg bg-primary px-4 font-semibold text-white hover:bg-primary-dark"
        >
          + קביעת טיפול
        </Link>
      </div>
      <CalendarBoard profile={profile} sp={sp} basePath="/calendar" />
    </AppShell>
  );
}
