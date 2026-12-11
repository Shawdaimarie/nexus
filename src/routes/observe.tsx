import { createFileRoute } from "@tanstack/react-router";
import { BootScreen } from "@/components/nexus/boot";
import { ObserveView } from "@/components/nexus/observe-view";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";

export const Route = createFileRoute("/observe")({ component: Observe });

function Observe() {
  const { user, isPending } = useCurrentUserState();
  if (isPending) return <BootScreen />;
  if (!user) return <RedirectToSignIn />;
  return <ObserveView />;
}
