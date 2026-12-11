import type { ChatMessage } from "@/lib/nexus/types";

function RichText({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|https?:\/\/[^\s)]+)/g);
  return (
    <p className="whitespace-pre-wrap break-words text-sm leading-6">
      {parts.map((part, index) => {
        if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
          return (
            <strong key={index} className="font-medium">
              {part.slice(2, -2)}
            </strong>
          );
        }
        if (part.startsWith("http")) {
          return (
            <a
              key={index}
              href={part}
              target="_blank"
              rel="noreferrer"
              className="underline decoration-line underline-offset-2"
            >
              {part}
            </a>
          );
        }
        return <span key={index}>{part}</span>;
      })}
    </p>
  );
}

export function Transcript({
  messages,
  running,
}: {
  messages: ChatMessage[];
  running: boolean;
}) {
  if (!messages.length) return null;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      {messages.map((message, index) => {
        const live = running && index === messages.length - 1 && message.role === "assistant";
        if (message.role === "user") {
          return (
            <div key={message.id} className="flex justify-end">
              <div className="max-w-[85%] rounded-2xl bg-subtle px-3 py-3 text-sm leading-6">
                <RichText text={message.content} />
              </div>
            </div>
          );
        }
        return (
          <article key={message.id} className="flex flex-col gap-3" aria-live={live ? "polite" : undefined}>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="text-sm font-medium">Nexus</h2>
              {message.model ? (
                <p className="font-mono text-xs text-faint">
                  {message.model}
                  {message.routeReason ? ` · ${message.routeReason}` : ""}
                </p>
              ) : null}
            </div>
            {message.tools.length ? (
              <div className="flex flex-col gap-2">
                {message.tools.map((tool) => (
                  <details
                    key={tool.id}
                    className="rounded-xl border border-line bg-elevated p-3"
                    open={tool.status === "running" || tool.output.length < 280}
                  >
                    <summary className="text-sm font-medium">
                      {tool.status === "running" ? "Running" : "Used"} {tool.name}
                      {tool.status === "done" && tool.ms ? ` · ${tool.ms} ms` : ""}
                    </summary>
                    {tool.input ? (
                      <pre className="mt-3 overflow-x-auto whitespace-pre-wrap font-mono text-xs text-muted">{tool.input}</pre>
                    ) : null}
                    {tool.output ? (
                      <pre className="mt-2 overflow-x-auto whitespace-pre-wrap font-mono text-xs text-fg">{tool.output}</pre>
                    ) : null}
                  </details>
                ))}
              </div>
            ) : null}
            {message.content ? (
              <RichText text={message.content} />
            ) : live ? (
              <p className="text-sm text-muted">Working through the next step.</p>
            ) : null}
            {message.role === "assistant" && message.promptTokens + message.completionTokens > 0 ? (
              <p className="font-mono text-xs text-faint">
                {message.promptTokens + message.completionTokens} tokens
              </p>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}
