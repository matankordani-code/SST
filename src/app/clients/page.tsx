import { Suspense } from "react";
import { requirePerm } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { Loading } from "@/components/loading";
import { MyClients } from "@/components/my-clients";

// "המטופלים שלי": every client of mine in one place. Search and filters, who
// needs something first, the fixed weekly slot and next session, call or
// WhatsApp, card and balance, and the clients who are not active anymore.
export default function ClientsPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const profile = await requirePerm("clients");
  const owner = profile.realRole === "owner";
  return (
    <AppShell profile={profile} active="/clients">
      <MyClients profile={profile} tiles={false} showImport={owner} showInactive />
    </AppShell>
  );
}
