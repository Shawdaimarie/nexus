import { lookup } from "node:dns/promises";
import type { Sql } from "@/lib/db";
import { calculate } from "./calculator.ts";
import { recallMemories, storeMemory } from "./memory.server.ts";
import { runScript } from "./script.ts";
import { isPublicIp, publicHttpUrl } from "./ssrf.ts";
import { clip } from "./text.ts";
import type { ToolSchema } from "./react-loop.ts";

/**
 * Built-in tools. To add one: append an entry to TOOLS.
 * The agent loop reads this list for schemas and dispatches `run` by name.
 */

export type ToolContext = {
  userId: string;
  workspaceId: string;
  sql: Sql;
  signal: AbortSignal;
};

type Tool = {
  name: string;
  description: string;
  parameters: ToolSchema["function"]["parameters"];
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<string>;
};

function str(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  return typeof value === "string" ? value.trim() : "";
}

async function assertResolved(url: URL): Promise<string | null> {
  let records: { address: string }[];
  try {
    records = await lookup(url.hostname, { all: true });
  } catch {
    return "Error: that host did not resolve.";
  }
  if (!records.length || records.some((record) => !isPublicIp(record.address))) {
    return "Error: that address is not allowed.";
  }
  return null;
}

function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&/g, "&")
    .replace(/</g, "<")
    .replace(/>/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/"/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

const TOOLS: Tool[] = [
  {
    name: "calculator",
    description: "Evaluate one arithmetic expression. Use this for every non-trivial number. Example: 0.17 * 4820.",
    parameters: {
      type: "object",
      properties: { expression: { type: "string", description: "Math expression. No statements." } },
      required: ["expression"],
    },
    async run(args) {
      const expression = str(args, "expression");
      if (!expression) return "Error: missing expression.";
      const out = calculate(expression);
      return out.ok ? out.result : `Error: ${out.error}`;
    },
  },
  {
    name: "web_search",
    description: "Search public web snippets (Wikipedia and DuckDuckGo). Use for facts you are not sure of.",
    parameters: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    },
    async run(args, ctx) {
      const query = str(args, "query").slice(0, 180);
      if (!query) return "Error: empty query.";
      const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(8000)]);
      const headers = { "User-Agent": "Nexus/1.0 (research agent)", Accept: "application/json" };
      const [wiki, ddg] = await Promise.allSettled([
        fetch(
          `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&utf8=1&format=json&srlimit=3`,
          { signal, headers },
        ).then((res) => res.json()),
        fetch(
          `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_redirect=1&no_html=1&skip_disambig=1`,
          { signal, headers },
        ).then((res) => res.json()),
      ]);
      const lines: string[] = [];
      if (ddg.status === "fulfilled") {
        const data = ddg.value as {
          Heading?: string;
          AbstractText?: string;
          AbstractURL?: string;
          RelatedTopics?: { Text?: string; FirstURL?: string }[];
        };
        if (data.AbstractText) {
          lines.push(`${data.Heading || query}\n${data.AbstractURL || ""}\n${data.AbstractText}`);
        }
        for (const topic of data.RelatedTopics ?? []) {
          if (topic?.Text && topic.FirstURL) lines.push(`${topic.Text}\n${topic.FirstURL}`);
        }
      }
      if (wiki.status === "fulfilled") {
        const hits =
          (wiki.value as { query?: { search?: { title: string; snippet: string }[] } }).query?.search ?? [];
        for (const hit of hits) {
          const slug = encodeURIComponent(hit.title.replace(/ /g, "_"));
          lines.push(
            `${hit.title}\nhttps://en.wikipedia.org/wiki/${slug}\n${hit.snippet.replace(/<[^>]+>/g, "")}`,
          );
        }
      }
      if (!lines.length) return "No results. Try a shorter query, or http_get a specific URL.";
      return lines.slice(0, 5).join("\n\n");
    },
  },
  {
    name: "http_get",
    description: "Fetch a public http(s) URL and return plain text. Refuses private networks and non-standard ports.",
    parameters: {
      type: "object",
      properties: { url: { type: "string" } },
      required: ["url"],
    },
    async run(args, ctx) {
      const url = publicHttpUrl(str(args, "url"));
      if (!url) return "Error: only public http(s) URLs on port 80 or 443 are allowed.";
      const blocked = await assertResolved(url);
      if (blocked) return blocked;
      let current = url;
      for (let hop = 0; hop < 3; hop += 1) {
        const res = await fetch(current, {
          redirect: "manual",
          signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(8000)]),
          headers: { "User-Agent": "Nexus/1.0 (research agent)", Accept: "text/html,application/json,text/plain" },
        });
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get("location");
          if (!location) return "Error: redirect without a location.";
          const next = publicHttpUrl(new URL(location, current).toString());
          if (!next) return "Error: redirect target is not allowed.";
          const nextBlocked = await assertResolved(next);
          if (nextBlocked) return nextBlocked;
          current = next;
          continue;
        }
        if (!res.ok) return `Error: ${res.status} from ${current.hostname}.`;
        const raw = await res.text();
        const type = res.headers.get("content-type") ?? "";
        const text = type.includes("html") ? htmlToText(raw) : raw;
        return clip(text, 5000);
      }
      return "Error: too many redirects.";
    },
  },
  {
    name: "list_files",
    description: "List file names stored in this workspace.",
    parameters: { type: "object", properties: {} },
    async run(_args, ctx) {
      const rows = await ctx.sql<{ name: string; bytes: number }>`
        select name, bytes from workspace_files
        where user_id = ${ctx.userId} and workspace_id = ${ctx.workspaceId}
        order by name asc
      `;
      if (!rows.length) return "No files in this workspace.";
      return rows.map((row) => `${row.name} (${row.bytes} bytes)`).join("\n");
    },
  },
  {
    name: "read_file",
    description: "Read a workspace file by its exact name.",
    parameters: {
      type: "object",
      properties: { name: { type: "string" } },
      required: ["name"],
    },
    async run(args, ctx) {
      const name = str(args, "name");
      if (!name) return "Error: missing file name.";
      const rows = await ctx.sql<{ content: string }>`
        select content from workspace_files
        where user_id = ${ctx.userId} and workspace_id = ${ctx.workspaceId} and name = ${name}
        order by created_at desc
        limit 1
      `;
      if (!rows[0]) return `Error: no file named "${name}". Call list_files.`;
      return clip(rows[0].content, 5000);
    },
  },
  {
    name: "remember",
    description: "Store one durable fact or preference in long-term memory. Do not store trivia from this turn unless asked.",
    parameters: {
      type: "object",
      properties: { fact: { type: "string" } },
      required: ["fact"],
    },
    async run(args, ctx) {
      return storeMemory(ctx.sql, ctx.userId, ctx.workspaceId, str(args, "fact"), "agent");
    },
  },
  {
    name: "recall",
    description: "Search long-term memory for facts related to a query.",
    parameters: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    },
    async run(args, ctx) {
      const query = str(args, "query");
      if (!query) return "Error: empty query.";
      const hits = await recallMemories(ctx.sql, ctx.userId, ctx.workspaceId, query, 5);
      if (!hits.length) return "No matching memories.";
      return hits.map((hit) => `- ${hit.content}`).join("\n");
    },
  },
  {
    name: "run_code",
    description:
      "Run a small NexusScript program. Not JavaScript. let, if, for, arrays, print. Functions: abs sqrt round floor ceil min max sum len str num range. Example: let s = 0\nfor n in range(1, 4) { s = s + n }\nprint(s)",
    parameters: {
      type: "object",
      properties: { code: { type: "string" } },
      required: ["code"],
    },
    async run(args) {
      const code = str(args, "code");
      if (!code) return "Error: missing code.";
      const out = runScript(code);
      return out.ok ? out.output || "(no output)" : `Error: ${out.error}`;
    },
  },
];

export function toolSchemas(): ToolSchema[] {
  return TOOLS.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

export async function runTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<string> {
  const tool = TOOLS.find((item) => item.name === name);
  if (!tool) {
    return `Error: unknown tool "${name}". Available: ${TOOLS.map((item) => item.name).join(", ")}.`;
  }
  return tool.run(args, ctx);
}
