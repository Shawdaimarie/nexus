# Nexus

Autonomous research agent: a ReAct loop, tools, per-workspace memory, and a trace of every step.

Nexus runs on this platform's stack (TanStack Start, Neon Postgres, Better Auth) and deploys to Vercel. `XAI_API_KEY` and `DATABASE_URL` are injected for you. Do not add a `.env` file.

## What you can do

- Chat in a workspace. Auto mode uses a fast model for short asks and `grok-4.5` when the request looks like real analysis. Fast and Deep override that.
- Tools: calculator, web search, public HTTP fetch, workspace files, long-term memory, and a small sandboxed language (NexusScript — not host JavaScript).
- Upload text files. The agent must call `read_file`; it is not shown the file body up front.
- Memory is a 256-d hashed vector stored as jsonb. Cosine similarity runs in the agent process because the preview database cannot load `pgvector`.
- Observability lists your own runs, token counts, and tool calls. It is not a cross-user admin view.

## Sign-in

Google, X, or email and password. Every workspace, file, memory, and run is scoped to the signed-in user.

## Data

Schema lives in `migrations/`. `0001_auth.sql` is Better Auth. `0002_nexus.sql` is the app. Migrations apply on preview startup and again when the app is published.

## Adding a tool

Append one object to `TOOLS` in `src/lib/nexus/tools.server.ts`. The loop in `src/lib/nexus/react-loop.ts` picks up the schema and dispatches `run` by name. Return a string. Throw only for unexpected failures; a string that starts with `Error:` lets the model recover.

```ts
{
  name: "time",
  description: "Return the current UTC time.",
  parameters: { type: "object", properties: {} },
  async run() {
    return new Date().toISOString();
  },
}
```

Keep tools user-initiated. The agent loop caps itself at 4 model rounds and a few hundred output tokens so a single message cannot run away.

## Voice

Dictate uses the browser speech recognizer. Speak replies uses `speechSynthesis`. Neither calls a billed voice model.
