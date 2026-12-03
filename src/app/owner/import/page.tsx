import { Suspense } from "react";
import { requirePerm } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { AppShell } from "@/components/app-shell";
import { Loading } from "@/components/loading";
import { Importer } from "./importer";
import { dayKey } from "@/lib/time";

export default function ImportPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const profile = await requirePerm("staff", 2);
  const supabase = await createClient();
  const [{ data: therapists }, { data: myId }, { data: clients }] = await Promise.all([
    supabase.from("therapists").select("id, display_name").eq("is_active", true).order("display_name"),
    supabase.rpc("my_therapist_id"),
    supabase.from("clients").select("id, full_name, therapist_id").eq("is_active", true).order("full_name"),
  ]);
  return (
    <AppShell profile={profile} active="/owner/clinic">
      <Importer
        therapists={therapists ?? []}
        defaultTherapistId={(myId as string) ?? ""}
        clients={(clients ?? []) as { id: string; full_name: string; therapist_id: string }[]}
        today={dayKey(new Date())}
      />
    </AppShell>
  );
}
