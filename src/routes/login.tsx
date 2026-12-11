import { createFileRoute, Navigate, useNavigate, useRouter } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { BootScreen } from "@/components/nexus/boot";
import { Mark } from "@/components/nexus/mark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient, GROK_PROVIDERS, signIn } from "@/lib/auth/client";
import { useCurrentUserState } from "@/lib/auth/use-current-user";

export const Route = createFileRoute("/login")({ component: Login });

function Login() {
  const { user, isPending } = useCurrentUserState();
  const navigate = useNavigate();
  const router = useRouter();
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (isPending) return <BootScreen />;
  if (user) return <Navigate to="/" />;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError("Use at least 8 characters.");
      return;
    }
    setBusy(true);
    try {
      const client = authClient as unknown as {
        signIn: {
          email: (input: { email: string; password: string }) => Promise<{ error: { message?: string } | null }>;
        };
        signUp: {
          email: (input: {
            email: string;
            password: string;
            name: string;
          }) => Promise<{ error: { message?: string } | null }>;
        };
      };
      const result =
        mode === "in"
          ? await client.signIn.email({ email, password })
          : await client.signUp.email({
              email,
              password,
              name: email.split("@")[0] || "Researcher",
            });
      if (result.error) {
        setError(result.error.message || "That didn't work.");
        return;
      }
      await authClient.getSession();
      await router.invalidate();
      await navigate({ to: "/" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-dvh bg-bg text-fg md:grid-cols-2">
      <section className="flex flex-col justify-between px-6 py-8 md:px-10 md:py-10">
        <div className="flex items-center gap-3">
          <Mark />
          <span className="text-sm font-medium tracking-wide">Nexus</span>
        </div>
        <div className="max-w-md py-12">
          <h1 className="text-3xl font-medium tracking-tight">Research that shows its work.</h1>
          <p className="mt-4 text-base text-muted">
            An agent that plans, calls tools, and keeps a memory of what it learns. Every step stays visible.
          </p>
        </div>
        <p className="text-sm text-faint">Search, calculate, read your files, remember.</p>
      </section>
      <section className="flex items-center border-t border-line px-6 py-8 md:border-t-0 md:border-l md:px-10">
        <div className="w-full max-w-sm">
          <h2 className="text-lg font-medium">{mode === "in" ? "Sign in" : "Create an account"}</h2>
          <div className="mt-6 flex flex-col gap-3">
            {GROK_PROVIDERS.map((provider) => (
              <Button
                key={provider.providerId}
                type="button"
                variant="secondary"
                onClick={() => void signIn(provider.providerId, { callbackURL: "/" })}
              >
                Continue with {provider.label}
              </Button>
            ))}
          </div>
          <div className="my-6 h-px bg-line" />
          <form className="flex flex-col gap-3" onSubmit={(event) => void onSubmit(event)}>
            <label className="text-sm text-muted" htmlFor="email">
              Email
            </label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
            <label className="text-sm text-muted" htmlFor="password">
              Password
            </label>
            <Input
              id="password"
              type="password"
              autoComplete={mode === "in" ? "current-password" : "new-password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
            {error ? <p className="text-sm text-danger">{error}</p> : null}
            <Button type="submit" disabled={busy}>
              {busy ? "Working" : mode === "in" ? "Sign in" : "Create account"}
            </Button>
          </form>
          <button
            type="button"
            className="mt-4 text-sm text-muted hover:text-fg"
            onClick={() => {
              setMode((value) => (value === "in" ? "up" : "in"));
              setError(null);
            }}
          >
            {mode === "in" ? "Need an account?" : "Already have an account?"}
          </button>
        </div>
      </section>
    </main>
  );
}
