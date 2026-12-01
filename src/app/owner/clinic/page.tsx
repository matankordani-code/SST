import { Suspense } from "react";
import { requireRole } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { Loading } from "@/components/loading";
import { MyClients } from "@/components/my-clients";
import { CalendarBoard } from "@/components/calendar-board";

// "הקליניקה שלי": the month tiles, my own schedule, then my clients.
export default function ClinicPage({ searchParams }: PageProps<"/owner/clinic">) {
  return (
    <Suspense fallback={<Loading />}>
      <Content searchParams={searchParams} />
    </Suspense>
  );
}

async function Content({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const profile = await requireRole("owner");
  return (
    <AppShell profile={profile} active="/owner/clinic">
      <MyClients profile={profile} showImport>
        <CalendarBoard profile={profile} sp={sp} basePath="/owner/clinic" defaultFilter="mine" title="הלו״ז שלי" />
      </MyClients>
    </AppShell>
  );
}
