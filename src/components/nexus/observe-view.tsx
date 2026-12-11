import { Link } from "@tanstack/react-router";
import { useEffect, useState, type ComponentType } from "react";
import { getObservability } from "@/lib/nexus/api";
import type { RunRow, ToolCount } from "@/lib/nexus/types";
import { useCurrentUser } from "@/lib/auth/use-current-user";

function dayKey(value: string): string {
  return value.slice(0, 10);
}

export function ObserveView() {
  const user = useCurrentUser();
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [tools, setTools] = useState<ToolCount[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [Chart, setChart] = useState<ComponentType<{
    days: { day: string; tokens: number }[];
    tools: ToolCount[];
  }> | null>(null);

  useEffect(() => {
    let on = true;
    void import("./usage-chart").then((mod) => {
      if (on) setChart(() => mod.UsageChart);
    });
    return () => {
      on = false;
    };
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    getObservability()
      .then((data) => {
        if (cancelled) return;
        setRuns(data.runs);
        setTools(data.tools);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Couldn't load activity.");
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const days = [...runs]
    .reverse()
    .reduce<{ day: string; tokens: number }[]>((acc, run) => {
      const label = dayKey(run.createdAt).slice(5);
      const last = acc[acc.length - 1];
      const tokens = run.promptTokens + run.completionTokens;
      if (last && last.day === label) last.tokens += tokens;
      else acc.push({ day: label, tokens });
      return acc;
    }, []);

  const totals = runs.reduce(
    (acc, run) => {
      acc.tokens += run.promptTokens + run.completionTokens;
      acc.steps += run.steps;
      return acc;
    },
    { tokens: 0, steps: 0 },
  );

  return (
    <main className="min-h-dvh bg-bg text-fg">
      <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-medium tracking-tight">Observability</h1>
            <p className="mt-1 text-sm text-muted">Your runs, tokens, and tool calls. Nothing here is shared.</p>
          </div>
          <Link to="/" className="inline-flex h-11 items-center rounded-lg border border-line px-4 text-sm font-medium hover:bg-elevated">
            Back
          </Link>
        </div>
        {error ? <p className="text-sm text-danger">{error}</p> : null}
        <div className="grid grid-cols-3 gap-3">
          {[
            ["Runs", String(runs.length)],
            ["Tokens", totals.tokens.toLocaleString()],
            ["Steps", String(totals.steps)],
          ].map(([label, value]) => (
            <div key={label} className="rounded-2xl border border-line bg-elevated p-4">
              <p className="text-xs text-faint">{label}</p>
              <p className="mt-2 font-mono text-lg tabular-nums">{value}</p>
            </div>
          ))}
        </div>
        {Chart ? <Chart days={days} tools={tools} /> : <div className="h-56 rounded-3xl bg-subtle" />}
        <div className="overflow-x-auto rounded-3xl border border-line">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="text-xs text-faint">
              <tr className="border-b border-line">
                <th className="px-4 py-3 font-medium">When</th>
                <th className="px-4 py-3 font-medium">Model</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Tokens</th>
                <th className="px-4 py-3 font-medium">Steps</th>
                <th className="px-4 py-3 font-medium">Route</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr key={run.id} className="border-b border-line last:border-0">
                  <td className="px-4 py-3 font-mono text-xs text-muted">{run.createdAt.slice(0, 19)}</td>
                  <td className="px-4 py-3">{run.model}</td>
                  <td className={`px-4 py-3 ${run.status === "ok" ? "text-ok" : run.status === "error" ? "text-danger" : "text-warn"}`}>
                    {run.status}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums">{run.promptTokens + run.completionTokens}</td>
                  <td className="px-4 py-3 font-mono tabular-nums">{run.steps}</td>
                  <td className="px-4 py-3 text-muted">{run.error || run.routeReason}</td>
                </tr>
              ))}
              {!runs.length ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-muted">
                    Send a message and the trace lands here.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
}
