import { Suspense } from "react";
import { requireRole } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { Loading } from "@/components/loading";
import { TherapistDashboard } from "@/components/therapist-dashboard";

// "הקליניקה שלי": the owner treats clients too, so this is the same board
// every therapist has (his own clients only), plus the Excel import.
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
      <TherapistDashboard profile={profile} sp={sp} basePath="/owner/clinic" owner />
    </AppShell>
  );
}
