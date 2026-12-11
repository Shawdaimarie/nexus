import { Mark } from "@/components/nexus/mark";

export function BootScreen() {
  return (
    <main className="flex h-dvh flex-col items-center justify-center gap-3 bg-bg px-6 text-center text-fg">
      <Mark />
      <h1 className="text-lg font-medium tracking-tight">Nexus</h1>
      <p className="text-sm text-muted">Research that shows its work.</p>
    </main>
  );
}
