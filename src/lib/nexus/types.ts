export type RouteMode = "auto" | "fast" | "deep";

export type Workspace = {
  id: string;
  name: string;
  instructions: string;
  createdAt: string;
};

export type Conversation = {
  id: string;
  title: string;
  updatedAt: string;
};

export type WorkspaceFile = {
  id: string;
  name: string;
  bytes: number;
};

export type MemoryItem = {
  id: string;
  content: string;
  source: string;
  createdAt: string;
};

export type ToolTrace = {
  id: string;
  name: string;
  input: string;
  output: string;
  ms: number;
  status: "running" | "done";
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  model: string | null;
  routeReason: string | null;
  promptTokens: number;
  completionTokens: number;
  tools: ToolTrace[];
};

export type RunRow = {
  id: string;
  model: string;
  status: string;
  routeReason: string;
  promptTokens: number;
  completionTokens: number;
  steps: number;
  latencyMs: number;
  error: string;
  createdAt: string;
};

export type ToolCount = {
  name: string;
  count: number;
};

export type AgentEvent =
  | { type: "meta"; runId: string; model: string; reason: string }
  | { type: "token"; text: string }
  | {
      type: "tool";
      phase: "start" | "end";
      id: string;
      name: string;
      input: string;
      output?: string;
      ms?: number;
    }
  | { type: "error"; message: string }
  | {
      type: "done";
      messageId: string;
      promptTokens: number;
      completionTokens: number;
      steps: number;
    };
