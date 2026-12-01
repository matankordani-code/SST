import { Suspense } from "react";
import { requireRole } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { Loading } from "@/components/loading";
import { TherapistDashboard } from "@/components/therapist-dashboard";

// The therapist's (or surf instructor's) own dashboard.
export default function TherapistPage({ searchParams }: PageProps<"/therapist">) {
  return (
    <Suspense fallback={<Loading />}>
      <Content searchParams={searchParams} />
    </Suspense>
  );
}

async function Content({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const profile = await requireRole("therapist", "surf_instructor");
  return (
    <AppShell profile={profile} active="/therapist" greet>
      <TherapistDashboard profile={profile} sp={sp} basePath="/therapist" />
    </AppShell>
  );
}
