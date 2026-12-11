import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const tooltipStyle = {
  background: "var(--color-elevated)",
  border: "1px solid var(--color-line)",
  borderRadius: 12,
  color: "var(--color-fg)",
  fontSize: 12,
};

export function UsageChart({
  days,
  tools,
}: {
  days: { day: string; tokens: number }[];
  tools: { name: string; count: number }[];
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="rounded-3xl border border-line bg-elevated p-4">
        <h2 className="text-sm font-medium">Tokens</h2>
        <p className="mt-1 text-sm text-muted">Prompt and completion tokens by day.</p>
        <div className="mt-4 h-56">
          {days.length ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={days}>
                <CartesianGrid stroke="var(--color-line)" vertical={false} />
                <XAxis dataKey="day" stroke="var(--color-faint)" fontSize={12} tickLine={false} axisLine={false} />
                <YAxis stroke="var(--color-faint)" fontSize={12} tickLine={false} axisLine={false} width={36} />
                <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "var(--color-subtle)" }} />
                <Bar dataKey="tokens" fill="var(--color-accent)" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-sm text-muted">No runs yet.</p>
          )}
        </div>
      </section>
      <section className="rounded-3xl border border-line bg-elevated p-4">
        <h2 className="text-sm font-medium">Tools</h2>
        <p className="mt-1 text-sm text-muted">How often each tool was called.</p>
        <div className="mt-4 h-56">
          {tools.length ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={tools} layout="vertical" margin={{ left: 16 }}>
                <CartesianGrid stroke="var(--color-line)" horizontal={false} />
                <XAxis type="number" stroke="var(--color-faint)" fontSize={12} tickLine={false} axisLine={false} allowDecimals={false} />
                <YAxis type="category" dataKey="name" stroke="var(--color-faint)" fontSize={12} tickLine={false} axisLine={false} width={88} />
                <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "var(--color-subtle)" }} />
                <Bar dataKey="count" fill="var(--color-accent)" radius={[0, 6, 6, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-sm text-muted">Tools show up after the first run.</p>
          )}
        </div>
      </section>
    </div>
  );
}
