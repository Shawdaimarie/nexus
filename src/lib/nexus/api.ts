import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { storeMemory } from "./memory.server.ts";
import { cleanFileName } from "./text.ts";
import type {
  ChatMessage,
  Conversation,
  MemoryItem,
  RunRow,
  ToolCount,
  Workspace,
  WorkspaceFile,
} from "./types.ts";

const BRIEFING = `# Field briefing

Project: portable long-term memory for a research agent.

Facts already checked:
- The preview database cannot load Postgres extensions, so vectors are stored as JSON and compared in the agent.
- The worked example used in demos is 17 percent of 4820.

Open questions:
- Which memories are worth keeping versus leaving in the transcript?
- When should a fast model hand off to a deeper one?

Preference: lead with the result, then the evidence.
`;

const STARTER_INSTRUCTIONS =
  "You are the research lead for this workspace. Verify numbers with the calculator and files with read_file. Cite titles and URLs from search results. Lead with the result.";

const STARTER_MEMORY = "Lead with the result, then the evidence. The user prefers concise answers.";

function mustId(id: string): string {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Invalid id.");
  return id;
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

async function seedWorkspace(userId: string): Promise<void> {
  const sql = await getSql();
  const id = crypto.randomUUID();
  await sql`
    insert into workspaces (id, user_id, name, instructions)
    values (${id}, ${userId}, 'Research', ${STARTER_INSTRUCTIONS})
  `;
  await sql`
    insert into workspace_files (id, user_id, workspace_id, name, mime, content, bytes)
    values (
      ${crypto.randomUUID()},
      ${userId},
      ${id},
      'briefing.md',
      'text/markdown',
      ${BRIEFING},
      ${BRIEFING.length}
    )
  `;
  await storeMemory(sql, userId, id, STARTER_MEMORY, "seed");
}

export const listWorkspaces = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<Workspace[]> => {
    const sql = await getSql();
    const load = async () =>
      sql<{ id: string; name: string; instructions: string; created_at: string }>`
        select id, name, instructions, created_at::text as created_at
        from workspaces
        where user_id = ${context.userId}
        order by updated_at desc
      `;
    let rows = await load();
    if (!rows.length) {
      await seedWorkspace(context.userId);
      rows = await load();
    }
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      instructions: row.instructions,
      createdAt: row.created_at,
    }));
  });

export const createWorkspace = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { name: string; instructions?: string }) => input)
  .handler(async ({ data, context }): Promise<Workspace> => {
    const name = asText(data.name).slice(0, 80);
    if (!name) throw new Error("Name the workspace.");
    const instructions = asText(data.instructions).slice(0, 4000);
    const sql = await getSql();
    const id = crypto.randomUUID();
    await sql`
      insert into workspaces (id, user_id, name, instructions)
      values (${id}, ${context.userId}, ${name}, ${instructions})
    `;
    return { id, name, instructions, createdAt: new Date().toISOString() };
  });

export const updateWorkspace = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { id: string; name: string; instructions: string }) => input)
  .handler(async ({ data, context }) => {
    const id = mustId(data.id);
    const name = asText(data.name).slice(0, 80);
    if (!name) throw new Error("Name the workspace.");
    const instructions = asText(data.instructions).slice(0, 4000);
    const sql = await getSql();
    const rows = await sql<{ id: string }>`
      update workspaces
      set name = ${name}, instructions = ${instructions}, updated_at = now()
      where id = ${id} and user_id = ${context.userId}
      returning id
    `;
    if (!rows[0]) throw new Error("Workspace not found.");
    return { ok: true as const };
  });

export const deleteWorkspace = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { id: string }) => input)
  .handler(async ({ data, context }) => {
    const id = mustId(data.id);
    const sql = await getSql();
    await sql`delete from workspaces where id = ${id} and user_id = ${context.userId}`;
    return { ok: true as const };
  });

export const listConversations = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { workspaceId: string }) => input)
  .handler(async ({ data, context }): Promise<Conversation[]> => {
    const workspaceId = mustId(data.workspaceId);
    const sql = await getSql();
    const rows = await sql<{ id: string; title: string; updated_at: string }>`
      select id, title, updated_at::text as updated_at
      from conversations
      where user_id = ${context.userId} and workspace_id = ${workspaceId}
      order by updated_at desc
    `;
    return rows.map((row) => ({ id: row.id, title: row.title, updatedAt: row.updated_at }));
  });

export const createConversation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { workspaceId: string }) => input)
  .handler(async ({ data, context }): Promise<Conversation> => {
    const workspaceId = mustId(data.workspaceId);
    const sql = await getSql();
    const owned = await sql<{ id: string }>`
      select id from workspaces where id = ${workspaceId} and user_id = ${context.userId}
    `;
    if (!owned[0]) throw new Error("Workspace not found.");
    const id = crypto.randomUUID();
    await sql`
      insert into conversations (id, user_id, workspace_id, title)
      values (${id}, ${context.userId}, ${workspaceId}, 'New thread')
    `;
    return { id, title: "New thread", updatedAt: new Date().toISOString() };
  });

export const deleteConversation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { id: string }) => input)
  .handler(async ({ data, context }) => {
    const id = mustId(data.id);
    const sql = await getSql();
    await sql`delete from conversations where id = ${id} and user_id = ${context.userId}`;
    return { ok: true as const };
  });

export const listMessages = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { conversationId: string }) => input)
  .handler(async ({ data, context }): Promise<ChatMessage[]> => {
    const conversationId = mustId(data.conversationId);
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      role: string;
      content: string;
      model: string | null;
      run_id: string | null;
      route_reason: string | null;
      prompt_tokens: number | null;
      completion_tokens: number | null;
    }>`
      select m.id, m.role, m.content, m.model, m.run_id,
             r.route_reason, r.prompt_tokens, r.completion_tokens
      from messages m
      left join agent_runs r on r.id = m.run_id and r.user_id = m.user_id
      where m.conversation_id = ${conversationId} and m.user_id = ${context.userId}
      order by m.created_at asc
    `;
    const steps = await sql<{
      run_id: string;
      id: string;
      name: string | null;
      input: string | null;
      output: string | null;
      latency_ms: number | null;
    }>`
      select s.run_id, s.id, s.name, s.input, s.output, s.latency_ms
      from agent_steps s
      join messages m on m.run_id = s.run_id and m.user_id = s.user_id
      where m.conversation_id = ${conversationId}
        and m.user_id = ${context.userId}
        and s.kind = 'tool'
      order by s.step_index asc
    `;
    const byRun = new Map<string, ChatMessage["tools"]>();
    for (const step of steps) {
      const list = byRun.get(step.run_id) ?? [];
      list.push({
        id: step.id,
        name: step.name ?? "tool",
        input: step.input ?? "",
        output: step.output ?? "",
        ms: Number(step.latency_ms ?? 0),
        status: "done",
      });
      byRun.set(step.run_id, list);
    }
    return rows.map((row) => ({
      id: row.id,
      role: row.role === "assistant" ? "assistant" : "user",
      content: row.content,
      model: row.model,
      routeReason: row.route_reason,
      promptTokens: Number(row.prompt_tokens ?? 0),
      completionTokens: Number(row.completion_tokens ?? 0),
      tools: row.run_id ? (byRun.get(row.run_id) ?? []) : [],
    }));
  });

export const listFiles = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { workspaceId: string }) => input)
  .handler(async ({ data, context }): Promise<WorkspaceFile[]> => {
    const workspaceId = mustId(data.workspaceId);
    const sql = await getSql();
    const rows = await sql<{ id: string; name: string; bytes: number }>`
      select id, name, bytes from workspace_files
      where user_id = ${context.userId} and workspace_id = ${workspaceId}
      order by name asc
    `;
    return rows.map((row) => ({ id: row.id, name: row.name, bytes: Number(row.bytes) }));
  });

export const addFile = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { workspaceId: string; name: string; content: string }) => input)
  .handler(async ({ data, context }): Promise<WorkspaceFile> => {
    const workspaceId = mustId(data.workspaceId);
    const name = cleanFileName(asText(data.name));
    const content = typeof data.content === "string" ? data.content : "";
    if (!content.trim()) throw new Error("That file is empty.");
    if (content.length > 80_000) throw new Error("Files are limited to 80,000 characters.");
    if (content.includes("\0")) throw new Error("Only text files can be stored.");
    const sql = await getSql();
    const owned = await sql<{ id: string }>`
      select id from workspaces where id = ${workspaceId} and user_id = ${context.userId}
    `;
    if (!owned[0]) throw new Error("Workspace not found.");
    const count = await sql<{ n: number }>`
      select count(*) as n from workspace_files
      where user_id = ${context.userId} and workspace_id = ${workspaceId}
    `;
    if (Number(count[0]?.n ?? 0) >= 40) throw new Error("This workspace already has 40 files.");
    const dup = await sql<{ id: string }>`
      select id from workspace_files
      where user_id = ${context.userId} and workspace_id = ${workspaceId} and name = ${name}
    `;
    if (dup[0]) throw new Error("A file with that name is already here.");
    const id = crypto.randomUUID();
    await sql`
      insert into workspace_files (id, user_id, workspace_id, name, mime, content, bytes)
      values (${id}, ${context.userId}, ${workspaceId}, ${name}, 'text/plain', ${content}, ${content.length})
    `;
    return { id, name, bytes: content.length };
  });

export const deleteFile = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { id: string }) => input)
  .handler(async ({ data, context }) => {
    const id = mustId(data.id);
    const sql = await getSql();
    await sql`delete from workspace_files where id = ${id} and user_id = ${context.userId}`;
    return { ok: true as const };
  });

export const listMemories = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { workspaceId: string }) => input)
  .handler(async ({ data, context }): Promise<MemoryItem[]> => {
    const workspaceId = mustId(data.workspaceId);
    const sql = await getSql();
    const rows = await sql<{ id: string; content: string; source: string; created_at: string }>`
      select id, content, source, created_at::text as created_at
      from memories
      where user_id = ${context.userId} and workspace_id = ${workspaceId}
      order by created_at desc
      limit 80
    `;
    return rows.map((row) => ({
      id: row.id,
      content: row.content,
      source: row.source,
      createdAt: row.created_at,
    }));
  });

export const addMemory = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { workspaceId: string; content: string }) => input)
  .handler(async ({ data, context }) => {
    const workspaceId = mustId(data.workspaceId);
    const content = asText(data.content);
    if (content.length < 3) throw new Error("Write a fuller fact.");
    const sql = await getSql();
    const owned = await sql<{ id: string }>`
      select id from workspaces where id = ${workspaceId} and user_id = ${context.userId}
    `;
    if (!owned[0]) throw new Error("Workspace not found.");
    const message = await storeMemory(sql, context.userId, workspaceId, content, "user");
    return { message };
  });

export const deleteMemory = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { id: string }) => input)
  .handler(async ({ data, context }) => {
    const id = mustId(data.id);
    const sql = await getSql();
    await sql`delete from memories where id = ${id} and user_id = ${context.userId}`;
    return { ok: true as const };
  });

export const getObservability = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ runs: RunRow[]; tools: ToolCount[] }> => {
    const sql = await getSql();
    const runs = await sql<{
      id: string;
      model: string;
      status: string;
      route_reason: string;
      prompt_tokens: number;
      completion_tokens: number;
      steps: number;
      latency_ms: number;
      error: string | null;
      created_at: string;
    }>`
      select id, model, status, route_reason, prompt_tokens, completion_tokens,
             steps, latency_ms, error, created_at::text as created_at
      from agent_runs
      where user_id = ${context.userId}
      order by created_at desc
      limit 80
    `;
    const tools = await sql<{ name: string; count: number }>`
      select coalesce(name, 'tool') as name, count(*) as count
      from agent_steps
      where user_id = ${context.userId} and kind = 'tool'
      group by name
      order by count desc
      limit 12
    `;
    return {
      runs: runs.map((row) => ({
        id: row.id,
        model: row.model,
        status: row.status,
        routeReason: row.route_reason,
        promptTokens: Number(row.prompt_tokens),
        completionTokens: Number(row.completion_tokens),
        steps: Number(row.steps),
        latencyMs: Number(row.latency_ms),
        error: row.error ?? "",
        createdAt: row.created_at,
      })),
      tools: tools.map((row) => ({ name: row.name, count: Number(row.count) })),
    };
  });
