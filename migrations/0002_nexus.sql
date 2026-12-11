-- Nexus: per-user workspaces, transcripts, files, vector memories, and run traces.
-- Embeddings are jsonb (not pgvector). The preview engine cannot load extensions,
-- so cosine similarity runs in the agent process. Same schema on Neon.

create table if not exists workspaces (
  id text primary key,
  user_id text not null,
  name text not null,
  instructions text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists workspaces_user_idx on workspaces (user_id, updated_at desc);

create table if not exists conversations (
  id text primary key,
  user_id text not null,
  workspace_id text not null references workspaces (id) on delete cascade,
  title text not null default 'New thread',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists conversations_user_ws_idx on conversations (user_id, workspace_id, updated_at desc);

create table if not exists messages (
  id text primary key,
  user_id text not null,
  conversation_id text not null references conversations (id) on delete cascade,
  run_id text,
  role text not null,
  content text not null,
  model text,
  created_at timestamptz not null default now()
);
create index if not exists messages_conv_idx on messages (conversation_id, created_at);

create table if not exists workspace_files (
  id text primary key,
  user_id text not null,
  workspace_id text not null references workspaces (id) on delete cascade,
  name text not null,
  mime text not null default 'text/plain',
  content text not null,
  bytes integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists workspace_files_ws_idx on workspace_files (user_id, workspace_id, name);

create table if not exists memories (
  id text primary key,
  user_id text not null,
  workspace_id text not null references workspaces (id) on delete cascade,
  content text not null,
  embedding jsonb not null,
  source text not null default 'agent',
  created_at timestamptz not null default now()
);
create index if not exists memories_ws_idx on memories (user_id, workspace_id, created_at desc);

create table if not exists agent_runs (
  id text primary key,
  user_id text not null,
  workspace_id text not null,
  conversation_id text not null references conversations (id) on delete cascade,
  model text not null,
  route_reason text not null default '',
  status text not null,
  prompt_tokens integer not null default 0,
  completion_tokens integer not null default 0,
  steps integer not null default 0,
  latency_ms integer not null default 0,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists agent_runs_user_idx on agent_runs (user_id, created_at desc);

create table if not exists agent_steps (
  id text primary key,
  user_id text not null,
  run_id text not null references agent_runs (id) on delete cascade,
  step_index integer not null,
  kind text not null,
  name text,
  input text,
  output text,
  prompt_tokens integer not null default 0,
  completion_tokens integer not null default 0,
  latency_ms integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists agent_steps_run_idx on agent_steps (run_id, step_index);
