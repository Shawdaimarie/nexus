import type { Sql } from "@/lib/db";
import { embed, parseVector, scoreMemory } from "./embed.ts";
import { clip } from "./text.ts";

/**
 * Long-term memory for one workspace.
 *
 * `storeMemory` embeds the fact and keeps the newest 200 rows.
 * `recallMemories` loads those rows and ranks them in process — there is no
 * vector index. That is deliberate: see embed.ts.
 */

const RECALL_LIMIT = 400;

export async function storeMemory(
  sql: Sql,
  userId: string,
  workspaceId: string,
  content: string,
  source: string,
): Promise<string> {
  const fact = content.replace(/\s+/g, " ").trim();
  if (fact.length < 3) return "Error: that fact is too short to remember.";
  const stored = clip(fact, 500);
  const existing = await sql<{ id: string }>`
    select id from memories
    where user_id = ${userId} and workspace_id = ${workspaceId} and content = ${stored}
    limit 1
  `;
  if (existing[0]) return "Already remembered.";
  const id = crypto.randomUUID();
  await sql`
    insert into memories (id, user_id, workspace_id, content, embedding, source)
    values (
      ${id},
      ${userId},
      ${workspaceId},
      ${stored},
      ${JSON.stringify(embed(stored))}::jsonb,
      ${source}
    )
  `;
  await sql`
    delete from memories
    where user_id = ${userId}
      and workspace_id = ${workspaceId}
      and id in (
        select id from memories
        where user_id = ${userId} and workspace_id = ${workspaceId}
        order by created_at desc
        offset 200
      )
  `;
  return `Remembered: ${stored}`;
}

export async function recallMemories(
  sql: Sql,
  userId: string,
  workspaceId: string,
  query: string,
  limit = 4,
): Promise<{ id: string; content: string; score: number }[]> {
  const rows = await sql<{ id: string; content: string; embedding: unknown }>`
    select id, content, embedding::text as embedding
    from memories
    where user_id = ${userId} and workspace_id = ${workspaceId}
    order by created_at desc
    limit ${RECALL_LIMIT}
  `;
  const qVec = embed(query);
  return rows
    .map((row) => {
      const vec = parseVector(row.embedding);
      const score = vec ? scoreMemory(query, row.content, qVec, vec) : 0;
      return { id: row.id, content: row.content, score };
    })
    .filter((row) => row.score >= 0.18)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
