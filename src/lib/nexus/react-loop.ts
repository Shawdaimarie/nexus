/**
 * ReAct loop.
 *
 * One step is: call the model with the transcript and tool schemas, stream any
 * text, and if the model asked for tools, run them and append the observations.
 * Repeat until the model answers with no tool calls, or the step budget ends
 * (then one last call with tools disabled so the user still gets an answer).
 *
 * The loop does not know about the database. Callers persist steps and decide
 * which tools exist. Add a tool by passing another schema + handling its name
 * in `runTool` — this file stays the same.
 */

export type ChatMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
};

export type ToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

export type ToolSchema = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: {
      type: "object";
      properties: Record<string, unknown>;
      required?: string[];
    };
  };
};

export type LoopEvent =
  | { type: "token"; text: string }
  | {
      type: "tool";
      phase: "start" | "end";
      id: string;
      name: string;
      input: string;
      output?: string;
      ms?: number;
    };

export type ToolStep = {
  name: string;
  input: string;
  output: string;
  ms: number;
};

type Acc = {
  content: string;
  tools: Map<number, { id: string; name: string; arguments: string }>;
  promptTokens: number;
  completionTokens: number;
};

const MAX_STEPS = 4;

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n[truncated]`;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Aborted"));
    };
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function postModel(
  apiKey: string,
  body: Record<string, unknown>,
  signal: AbortSignal,
): Promise<Response> {
  const run = () =>
    fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal,
    });
  let res = await run();
  if ((res.status === 429 || res.status === 503) && !signal.aborted) {
    await sleep(700, signal);
    res = await run();
  }
  return res;
}

async function consume(res: Response, onToken: (text: string) => void): Promise<Acc> {
  const acc: Acc = {
    content: "",
    tools: new Map(),
    promptTokens: 0,
    completionTokens: 0,
  };
  const reader = res.body?.getReader();
  if (!reader) throw new Error("The model returned an empty body.");
  const decoder = new TextDecoder();
  let buf = "";
  let sawSse = false;

  const takeUsage = (usage: { prompt_tokens?: number; completion_tokens?: number } | undefined) => {
    if (!usage) return;
    acc.promptTokens = Math.max(acc.promptTokens, usage.prompt_tokens ?? 0);
    acc.completionTokens = Math.max(acc.completionTokens, usage.completion_tokens ?? 0);
  };

  const takeDelta = (delta: {
    content?: string;
    tool_calls?: {
      index?: number;
      id?: string;
      function?: { name?: string; arguments?: string };
    }[];
  }) => {
    if (delta.content) {
      acc.content += delta.content;
      onToken(delta.content);
    }
    for (const call of delta.tool_calls ?? []) {
      const index = call.index ?? 0;
      const cur = acc.tools.get(index) ?? { id: "", name: "", arguments: "" };
      if (call.id) cur.id = call.id;
      if (call.function?.name) cur.name += call.function.name;
      if (call.function?.arguments) cur.arguments += call.function.arguments;
      acc.tools.set(index, cur);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      sawSse = true;
      const data = trimmed.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      let json: {
        choices?: { delta?: Parameters<typeof takeDelta>[0]; message?: Parameters<typeof takeDelta>[0] }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      try {
        json = JSON.parse(data) as typeof json;
      } catch {
        continue;
      }
      takeUsage(json.usage);
      const choice = json.choices?.[0];
      if (choice?.delta) takeDelta(choice.delta);
      else if (choice?.message) takeDelta(choice.message);
    }
  }

  if (!sawSse && buf.trim().startsWith("{")) {
    const json = JSON.parse(buf) as {
      choices?: { message?: { content?: string; tool_calls?: ToolCall[] } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    takeUsage(json.usage);
    const message = json.choices?.[0]?.message;
    if (message?.content) onToken(message.content);
    acc.content += message?.content ?? "";
    message?.tool_calls?.forEach((call, index) => {
      acc.tools.set(index, {
        id: call.id,
        name: call.function.name,
        arguments: call.function.arguments,
      });
    });
  }
  return acc;
}

function toCalls(acc: Acc): ToolCall[] {
  return [...acc.tools.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, call], index) => ({
      id: call.id || `call_${index}`,
      type: "function" as const,
      function: { name: call.name, arguments: call.arguments || "{}" },
    }))
    .filter((call) => call.function.name);
}

export async function runReAct(opts: {
  apiKey: string;
  model: string;
  fallbackModel?: string;
  maxTokens: number;
  reasoning?: "low";
  messages: ChatMessage[];
  tools: ToolSchema[];
  runTool: (name: string, args: Record<string, unknown>) => Promise<string>;
  signal: AbortSignal;
  emit: (event: LoopEvent) => void;
}): Promise<{
  text: string;
  promptTokens: number;
  completionTokens: number;
  modelSteps: number;
  toolSteps: ToolStep[];
}> {
  const messages = opts.messages.map((message) => ({ ...message }));
  let model = opts.model;
  let promptTokens = 0;
  let completionTokens = 0;
  let modelSteps = 0;
  const toolSteps: ToolStep[] = [];
  let answer = "";
  let usedFallback = false;

  const call = async (allowTools: boolean) => {
    const body: Record<string, unknown> = {
      model,
      messages,
      max_tokens: opts.maxTokens,
      stream: true,
      stream_options: { include_usage: true },
    };
    if (opts.reasoning) body.reasoning_effort = opts.reasoning;
    if (allowTools && opts.tools.length) {
      body.tools = opts.tools;
      body.tool_choice = "auto";
    } else {
      body.tool_choice = "none";
    }
    let res = await postModel(opts.apiKey, body, opts.signal);
    if (res.status === 404 && opts.fallbackModel && model !== opts.fallbackModel && !usedFallback) {
      usedFallback = true;
      model = opts.fallbackModel;
      body.model = model;
      res = await postModel(opts.apiKey, body, opts.signal);
    }
    if (!res.ok) {
      const detail = clip(await res.text().catch(() => ""), 240);
      throw new Error(`The model returned ${res.status}${detail ? `: ${detail}` : "."}`);
    }
    let separated = false;
    const acc = await consume(res, (text) => {
      if (!separated && answer) {
        opts.emit({ type: "token", text: "\n\n" });
        separated = true;
      }
      opts.emit({ type: "token", text });
    });
    promptTokens += acc.promptTokens;
    completionTokens += acc.completionTokens;
    modelSteps += 1;
    return acc;
  };

  for (let step = 0; step < MAX_STEPS; step += 1) {
    if (opts.signal.aborted) throw new Error("Aborted");
    const acc = await call(true);
    const calls = toCalls(acc);
    if (acc.content.trim()) {
      answer = answer ? `${answer}\n\n${acc.content.trim()}` : acc.content.trim();
    }
    if (!calls.length) {
      return { text: answer, promptTokens, completionTokens, modelSteps, toolSteps };
    }

    messages.push({
      role: "assistant",
      content: acc.content,
      tool_calls: calls,
    });

    for (const callSpec of calls.slice(0, 6)) {
      if (opts.signal.aborted) throw new Error("Aborted");
      const raw = callSpec.function.arguments;
      let args: Record<string, unknown> = {};
      let output: string;
      try {
        const parsed = JSON.parse(raw || "{}") as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          output = "Error: arguments must be a JSON object.";
        } else {
          args = parsed as Record<string, unknown>;
          opts.emit({
            type: "tool",
            phase: "start",
            id: callSpec.id,
            name: callSpec.function.name,
            input: clip(raw, 2000),
          });
          const started = Date.now();
          try {
            output = clip(await opts.runTool(callSpec.function.name, args), 5000);
          } catch (err) {
            output = `Error: ${err instanceof Error ? err.message : "Tool failed."}`;
          }
          const ms = Date.now() - started;
          opts.emit({
            type: "tool",
            phase: "end",
            id: callSpec.id,
            name: callSpec.function.name,
            input: clip(raw, 2000),
            output,
            ms,
          });
          toolSteps.push({
            name: callSpec.function.name,
            input: clip(raw, 4000),
            output,
            ms,
          });
        }
      } catch {
        output = `Error: invalid JSON arguments: ${clip(raw, 200)}`;
      }
      if (!toolSteps.some((stepRow) => stepRow.input === clip(raw, 4000) && stepRow.name === callSpec.function.name)) {
        toolSteps.push({
          name: callSpec.function.name,
          input: clip(raw, 4000),
          output,
          ms: 0,
        });
      }
      messages.push({
        role: "tool",
        tool_call_id: callSpec.id,
        content: output,
      });
    }
  }

  const finalAcc = await call(false);
  if (finalAcc.content.trim()) {
    answer = answer ? `${answer}\n\n${finalAcc.content.trim()}` : finalAcc.content.trim();
  }
  return {
    text: answer || "I hit the step limit before I could finish that.",
    promptTokens,
    completionTokens,
    modelSteps,
    toolSteps,
  };
}
