import { getSql } from "@/lib/db";
import { recallMemories } from "./memory.server.ts";
import { runReAct } from "./react-loop.ts";
import { DEEP_MODEL, routeModel } from "./router.ts";
import { clip, oneLine } from "./text.ts";
import { runTool, toolSchemas } from "./tools.server.ts";
import type { AgentEvent, RouteMode } from "./types.ts";

/**
 * One user turn: persist the message, build workspace context (instructions,
 * files, recalled memories), route a model, then run the ReAct loop.
 * Tool traces and token counts are written to agent_runs / agent_steps.
 */

const SCRIPT_HELP = `NexusScript, not JavaScript:
let s = 0
for n in range(1, 4) { s = s + n }
print(s)
Functions: abs sqrt round floor ceil min max sum len str num range print.`;

function isId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);
}

function publicError(err: unknown, aborted: boolean): string {
  if (aborted) return "Stopped.";
  if (err instanceof Error && err.message.startsWith("The model returned")) return err.message;
  return "The run failed before it finished.";
}

async function executeTurn(opts: {
  userId: string;
  workspaceId: string;
  conversationId: string;
  content: string;
  mode: RouteMode;
  signal: AbortSignal;
  emit: (event: AgentEvent) => void;
}) {
  const sql = await getSql();
  const conversations = await sql<{ id: string; workspace_id: string }>`
    select id, workspace_id from conversations
    where id = ${opts.conversationId} and user_id = ${opts.userId}
  `;
  const conversation = conversations[0];
  if (!conversation || conversation.workspace_id !== opts.workspaceId) {
    opts.emit({ type: "error", message: "That thread is not available." });
    return;
  }

  const apiKey = process.env.XAI_API_KEY;
  if (!apiKey) {
    opts.emit({ type: "error", message: "AI is not available in this environment." });
    return;
  }

  const workspaces = await sql<{ name: string; instructions: string }>`
    select name, instructions from workspaces
    where id = ${opts.workspaceId} and user_id = ${opts.userId}
  `;
  const workspace = workspaces[0];
  if (!workspace) {
    opts.emit({ type: "error", message: "That workspace is not available." });
    return;
  }

  const title = oneLine(opts.content, 72);
  await sql`
    update conversations
    set updated_at = now(),
        title = case when title = 'New thread' then ${title} else title end
    where id = ${opts.conversationId} and user_id = ${opts.userId}
  `;
  await sql`
    insert into messages (id, user_id, conversation_id, role, content)
    values (${crypto.randomUUID()}, ${opts.userId}, ${opts.conversationId}, 'user', ${opts.content})
  `;

  const history = await sql<{ role: string; content: string }>`
    select role, content from messages
    where conversation_id = ${opts.conversationId}
      and user_id = ${opts.userId}
      and role in ('user', 'assistant')
    order by created_at desc
    limit 12
  `;
  const files = await sql<{ name: string; bytes: number }>`
    select name, bytes from workspace_files
    where user_id = ${opts.userId} and workspace_id = ${opts.workspaceId}
    order by name asc
    limit 40
  `;
  const memories = await recallMemories(sql, opts.userId, opts.workspaceId, opts.content, 4);
  const routed = routeModel(opts.content, opts.mode);
  const runId = crypto.randomUUID();
  const started = Date.now();
  await sql`
    insert into agent_runs (
      id, user_id, workspace_id, conversation_id, model, route_reason, status
    ) values (
      ${runId},
      ${opts.userId},
      ${opts.workspaceId},
      ${opts.conversationId},
      ${routed.model},
      ${routed.reason},
      'running'
    )
  `;
  opts.emit({ type: "meta", runId, model: routed.model, reason: routed.reason });

  const fileBlock = files.length
    ? files.map((file) => `- ${file.name} (${file.bytes} bytes)`).join("\n")
    : "(none)";
  const memoryBlock = memories.length
    ? memories.map((memory) => `- ${memory.content}`).join("\n")
    : "(none yet)";
  const system = [
    `You are Nexus, the research agent for the workspace "${workspace.name}".`,
    `Today is ${new Date().toISOString().slice(0, 10)}.`,
    "Use tools instead of guessing numbers, file contents, or current facts. Then answer the user. Lead with the result.",
    "",
    "Workspace instructions:",
    workspace.instructions.trim() || "(none)",
    "",
    "Memories already recalled:",
    memoryBlock,
    "",
    "Files in this workspace:",
    fileBlock,
    "",
    "Tool rules:",
    "- calculator for arithmetic.",
    "- web_search for external facts. Cite the title and URL you were given.",
    "- read_file and list_files for workspace files. Never invent file contents.",
    "- http_get for one specific public URL.",
    "- remember only stable preferences or facts the user wants kept.",
    "- recall if you need more memory than the list above.",
    `- run_code for small programs. ${SCRIPT_HELP}`,
    "If a tool errors, adjust once or say what failed. Do not claim a tool ran unless it did.",
  ].join("\n");

  try {
    const result = await runReAct({
      apiKey,
      model: routed.model,
      fallbackModel: DEEP_MODEL,
      maxTokens: routed.maxTokens,
      reasoning: routed.reasoning,
      tools: toolSchemas(),
      signal: opts.signal,
      messages: [
        { role: "system", content: system },
        ...history.reverse().map((message) => ({
          role: message.role === "assistant" ? ("assistant" as const) : ("user" as const),
          content: clip(message.content, 4000),
        })),
      ],
      emit: (event) => opts.emit(event),
      runTool: (name, args) =>
        runTool(name, args, {
          userId: opts.userId,
          workspaceId: opts.workspaceId,
          sql,
          signal: opts.signal,
        }),
    });
    const text = result.text.trim() || "I didn't produce an answer. Try rephrasing.";
    const latency = Date.now() - started;
    const messageId = crypto.randomUUID();
    await sql`
      insert into messages (id, user_id, conversation_id, run_id, role, content, model)
      values (
        ${messageId},
        ${opts.userId},
        ${opts.conversationId},
        ${runId},
        'assistant',
        ${text},
        ${routed.model}
      )
    `;
    let stepIndex = 0;
    await sql`
      insert into agent_steps (
        id, user_id, run_id, step_index, kind, name, input, output,
        prompt_tokens, completion_tokens, latency_ms
      ) values (
        ${crypto.randomUUID()},
        ${opts.userId},
        ${runId},
        ${stepIndex},
        'model',
        ${routed.model},
        ${clip(opts.content, 500)},
        ${clip(text, 4000)},
        ${result.promptTokens},
        ${result.completionTokens},
        ${latency}
      )
    `;
    for (const tool of result.toolSteps) {
      stepIndex += 1;
      await sql`
        insert into agent_steps (
          id, user_id, run_id, step_index, kind, name, input, output, latency_ms
        ) values (
          ${crypto.randomUUID()},
          ${opts.userId},
          ${runId},
          ${stepIndex},
          'tool',
          ${tool.name},
          ${tool.input},
          ${tool.output},
          ${tool.ms}
        )
      `;
    }
    await sql`
      update agent_runs
      set status = 'ok',
          prompt_tokens = ${result.promptTokens},
          completion_tokens = ${result.completionTokens},
          steps = ${stepIndex + 1},
          latency_ms = ${latency}
      where id = ${runId} and user_id = ${opts.userId}
    `;
    opts.emit({
      type: "done",
      messageId,
      promptTokens: result.promptTokens,
      completionTokens: result.completionTokens,
      steps: stepIndex + 1,
    });
  } catch (err) {
    const aborted = opts.signal.aborted || (err instanceof Error && err.message === "Aborted");
    const message = publicError(err, aborted);
    console.error("[nexus]", err instanceof Error ? err.message : err);
    await sql`
      update agent_runs
      set status = ${aborted ? "aborted" : "error"},
          error = ${message},
          latency_ms = ${Date.now() - started}
      where id = ${runId} and user_id = ${opts.userId}
    `;
    opts.emit({ type: "error", message });
  }
}

export async function handleAgentRequest(request: Request): Promise<Response> {
  const { assertSameSiteRequest, CrossSiteRequestError } = await import("@/lib/auth/isolation.server");
  try {
    assertSameSiteRequest();
  } catch (err) {
    if (err instanceof CrossSiteRequestError) return new Response("Forbidden", { status: 403 });
    throw err;
  }

  const { getSessionUser } = await import("@/lib/auth/verify.server");
  const header = request.headers.get("authorization");
  const bearer = header?.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : undefined;
  const user = await getSessionUser(bearer);
  if (!user) return new Response("Unauthorized", { status: 401 });

  let payload: { workspaceId?: unknown; conversationId?: unknown; content?: unknown; mode?: unknown };
  try {
    const raw = await request.text();
    if (raw.length > 20_000) return new Response("Message is too large.", { status: 413 });
    payload = JSON.parse(raw) as typeof payload;
  } catch {
    return new Response("Bad request.", { status: 400 });
  }

  const content = typeof payload.content === "string" ? payload.content.trim() : "";
  const mode: RouteMode =
    payload.mode === "fast" || payload.mode === "deep" || payload.mode === "auto" ? payload.mode : "auto";
  if (!content || content.length > 8000) {
    return new Response("Write a message under 8000 characters.", { status: 400 });
  }
  if (!isId(payload.conversationId) || !isId(payload.workspaceId)) {
    return new Response("Missing workspace.", { status: 400 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (event: AgentEvent) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          /* client went away */
        }
      };
      try {
        await executeTurn({
          userId: user.id,
          workspaceId: payload.workspaceId as string,
          conversationId: payload.conversationId as string,
          content,
          mode,
          signal: request.signal,
          emit,
        });
      } catch (err) {
        console.error("[nexus]", err instanceof Error ? err.message : err);
        emit({ type: "error", message: "The run failed before it finished." });
      } finally {
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
