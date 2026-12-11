import { createFileRoute } from "@tanstack/react-router";
import { BootScreen } from "@/components/nexus/boot";
import { NexusApp } from "@/components/nexus/nexus-app";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  const { user, isPending } = useCurrentUserState();
  if (isPending) return <BootScreen />;
  if (!user) return <RedirectToSignIn />;
  return <NexusApp />;
}
