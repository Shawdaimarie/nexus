import { Link } from "@tanstack/react-router";
import { Activity, FileText, Menu, Mic, Plus, Square, Trash2, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { UserButton } from "@/lib/auth/gates";
import { getBearerToken } from "@/lib/auth/client";
import { useCurrentUser } from "@/lib/auth/use-current-user";
import {
  addFile,
  addMemory,
  createConversation,
  createWorkspace,
  deleteConversation,
  deleteFile,
  deleteMemory,
  deleteWorkspace,
  listConversations,
  listFiles,
  listMemories,
  listMessages,
  listWorkspaces,
  updateWorkspace,
} from "@/lib/nexus/api";
import { apiUrl } from "@/lib/nexus/api-url";
import { formatBytes } from "@/lib/nexus/text";
import type { AgentEvent, ChatMessage, Conversation, MemoryItem, RouteMode, Workspace, WorkspaceFile } from "@/lib/nexus/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Mark } from "@/components/nexus/mark";
import { Transcript } from "@/components/nexus/transcript";

const DEMOS = [
  {
    label: "Calculate",
    text: "What is 17% of 4820? Use the calculator and lead with the number.",
  },
  {
    label: "Read the briefing",
    text: "Read briefing.md and list the open questions.",
  },
  {
    label: "Search and remember",
    text: "Search for what pgvector is, in two sentences, then remember that this workspace cares about portable vector search.",
  },
];

type SpeechRec = {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: { [index: number]: { 0: { transcript: string } } } }) => void) | null;
  onerror: (() => void) | null;
  start: () => void;
};

function readSse(body: ReadableStream<Uint8Array>, onEvent: (event: AgentEvent) => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const pump = async (): Promise<void> => {
    const { done, value } = await reader.read();
    if (done) return;
    buf += decoder.decode(value, { stream: true });
    const chunks = buf.split("\n\n");
    buf = chunks.pop() ?? "";
    for (const chunk of chunks) {
      const line = chunk.split("\n").find((item) => item.startsWith("data:"));
      if (!line) continue;
      onEvent(JSON.parse(line.slice(5).trim()) as AgentEvent);
    }
    await pump();
  };
  return pump();
}

function speak(text: string) {
  if (typeof window === "undefined" || !window.speechSynthesis) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text.replace(/https?:\/\/\S+/g, "").slice(0, 500));
  utter.rate = 1;
  window.speechSynthesis.speak(utter);
}

export function NexusApp() {
  const user = useCurrentUser();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [files, setFiles] = useState<WorkspaceFile[]>([]);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [mode, setMode] = useState<RouteMode>("auto");
  const [draft, setDraft] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);
  const [navOpen, setNavOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editName, setEditName] = useState("");
  const [editInstructions, setEditInstructions] = useState("");
  const [newName, setNewName] = useState("");
  const [memoryDraft, setMemoryDraft] = useState("");
  const [speakReplies, setSpeakReplies] = useState(false);
  const [voiceOk, setVoiceOk] = useState(false);
  const [listening, setListening] = useState(false);
  const pendingConv = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const workspace = workspaces.find((item) => item.id === workspaceId) ?? null;

  useEffect(() => {
    const host = window as unknown as {
      SpeechRecognition?: new () => SpeechRec;
      webkitSpeechRecognition?: new () => SpeechRec;
    };
    setVoiceOk(Boolean(host.SpeechRecognition || host.webkitSpeechRecognition));
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    listWorkspaces()
      .then((rows) => {
        if (cancelled) return;
        setWorkspaces(rows);
        setWorkspaceId((current) =>
          current && rows.some((row) => row.id === current) ? current : (rows[0]?.id ?? null),
        );
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Couldn't load workspaces.");
      })
      .finally(() => {
        if (!cancelled) setBooting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    Promise.all([
      listConversations({ data: { workspaceId } }),
      listFiles({ data: { workspaceId } }),
      listMemories({ data: { workspaceId } }),
    ])
      .then(([threads, fileRows, memoryRows]) => {
        if (cancelled) return;
        setConversations(threads);
        setFiles(fileRows);
        setMemories(memoryRows);
        setConversationId((current) =>
          current && threads.some((row) => row.id === current) ? current : (threads[0]?.id ?? null),
        );
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Couldn't load this workspace.");
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  useEffect(() => {
    if (!conversationId) {
      setMessages([]);
      return;
    }
    if (pendingConv.current === conversationId) return;
    let cancelled = false;
    listMessages({ data: { conversationId } })
      .then((rows) => {
        if (!cancelled) setMessages(rows);
      })
      .catch(() => {
        if (!cancelled) setMessages([]);
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId]);

  useEffect(() => {
    const node = scrollerRef.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
  }, [messages, running]);

  function selectWorkspace(id: string) {
    setWorkspaceId(id);
    setConversationId(null);
    setMessages([]);
    setNavOpen(false);
    setError(null);
  }

  async function send(text: string) {
    const content = text.trim();
    if (!content || running || !workspaceId) return;
    setError(null);
    setDraft("");
    setRunning(true);
    const controller = new AbortController();
    abortRef.current = controller;
    const asstId = `local-a-${crypto.randomUUID()}`;
    try {
      let convId = conversationId;
      if (!convId) {
        const conv = await createConversation({ data: { workspaceId } });
        pendingConv.current = conv.id;
        convId = conv.id;
        setConversations((prev) => [conv, ...prev.filter((item) => item.id !== conv.id)]);
        setConversationId(conv.id);
      }
      const userMsg: ChatMessage = {
        id: `local-u-${crypto.randomUUID()}`,
        role: "user",
        content,
        model: null,
        routeReason: null,
        promptTokens: 0,
        completionTokens: 0,
        tools: [],
      };
      const assistant: ChatMessage = {
        id: asstId,
        role: "assistant",
        content: "",
        model: null,
        routeReason: null,
        promptTokens: 0,
        completionTokens: 0,
        tools: [],
      };
      setMessages((prev) => [...prev, userMsg, assistant]);
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      const token = getBearerToken();
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(apiUrl("/api/agent"), {
        method: "POST",
        credentials: "same-origin",
        headers,
        body: JSON.stringify({ workspaceId, conversationId: convId, content, mode }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        throw new Error((await res.text().catch(() => "")) || `Request failed (${res.status})`);
      }
      await readSse(res.body, (event) => {
        if (event.type === "meta") {
          setMessages((prev) =>
            prev.map((item) =>
              item.id === asstId ? { ...item, model: event.model, routeReason: event.reason } : item,
            ),
          );
        } else if (event.type === "token") {
          setMessages((prev) =>
            prev.map((item) => (item.id === asstId ? { ...item, content: item.content + event.text } : item)),
          );
        } else if (event.type === "tool") {
          setMessages((prev) =>
            prev.map((item) => {
              if (item.id !== asstId) return item;
              const tools = item.tools.slice();
              const idx = tools.findIndex((tool) => tool.id === event.id);
              const next = {
                id: event.id,
                name: event.name,
                input: event.input,
                output: event.output ?? (idx >= 0 ? tools[idx].output : ""),
                ms: event.ms ?? 0,
                status: event.phase === "end" ? ("done" as const) : ("running" as const),
              };
              if (idx >= 0) tools[idx] = next;
              else tools.push(next);
              return { ...item, tools };
            }),
          );
        } else if (event.type === "error") {
          setError(event.message);
        }
      });
      pendingConv.current = null;
      const [rows, threads, memoryRows] = await Promise.all([
        listMessages({ data: { conversationId: convId } }),
        listConversations({ data: { workspaceId } }),
        listMemories({ data: { workspaceId } }),
      ]);
      setMessages(rows);
      setConversations(threads);
      setMemories(memoryRows);
      if (speakReplies) {
        const last = [...rows].reverse().find((item) => item.role === "assistant" && item.content);
        if (last) speak(last.content);
      }
    } catch (err) {
      pendingConv.current = null;
      if (err instanceof DOMException && err.name === "AbortError") setError("Stopped.");
      else setError(err instanceof Error ? err.message : "The run failed.");
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  }

  function dictate() {
    const host = window as unknown as {
      SpeechRecognition?: new () => SpeechRec;
      webkitSpeechRecognition?: new () => SpeechRec;
    };
    const Ctor = host.SpeechRecognition || host.webkitSpeechRecognition;
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "en-US";
    rec.interimResults = false;
    rec.onresult = (event) => {
      const text = event.results[0]?.[0]?.transcript ?? "";
      if (text) setDraft((prev) => (prev ? `${prev} ${text}` : text));
      setListening(false);
    };
    rec.onerror = () => setListening(false);
    setListening(true);
    rec.start();
  }

  async function onUpload(file: File) {
    if (!workspaceId) return;
    const content = await file.text();
    await addFile({ data: { workspaceId, name: file.name, content } });
    setFiles(await listFiles({ data: { workspaceId } }));
  }

  const sidebar = (
    <div className="flex h-full w-72 flex-col bg-elevated">
      <div className="flex items-center gap-3 px-4 py-4">
        <Mark />
        <div>
          <p className="text-sm font-medium tracking-wide">Nexus</p>
          <p className="text-xs text-faint">Research agent</p>
        </div>
      </div>
      <div className="flex items-center justify-between px-3">
        <p className="px-1 text-xs font-medium text-faint">Workspaces</p>
        <Button variant="ghost" size="icon" className="h-9 w-9" aria-label="New workspace" onClick={() => setNewOpen(true)}>
          <Plus className="h-4 w-4" />
        </Button>
      </div>
      <div className="flex flex-col gap-1 px-3">
        {workspaces.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => selectWorkspace(item.id)}
            className={`h-10 truncate rounded-lg px-3 text-left text-sm ${item.id === workspaceId ? "bg-subtle text-fg" : "text-muted hover:bg-subtle"}`}
          >
            {item.name}
          </button>
        ))}
      </div>
      <div className="mt-4 flex items-center justify-between px-4">
        <p className="text-xs font-medium text-faint">Threads</p>
        <Button
          variant="ghost"
          size="sm"
          disabled={!workspaceId || running}
          onClick={() => {
            setConversationId(null);
            setMessages([]);
            setNavOpen(false);
          }}
        >
          New
        </Button>
      </div>
      <div className="mt-1 min-h-0 flex-1 overflow-y-auto px-3">
        {conversations.map((thread) => (
          <div key={thread.id} className="group flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                pendingConv.current = null;
                setConversationId(thread.id);
                setNavOpen(false);
              }}
              className={`h-10 min-w-0 flex-1 truncate rounded-lg px-3 text-left text-sm ${thread.id === conversationId ? "bg-subtle" : "text-muted hover:bg-subtle"}`}
            >
              {thread.title}
            </button>
            <button
              type="button"
              aria-label={`Delete ${thread.title}`}
              className="grid h-9 w-9 place-items-center rounded-lg text-faint hover:bg-subtle hover:text-fg"
              onClick={() => {
                void deleteConversation({ data: { id: thread.id } }).then(() => {
                  setConversations((prev) => prev.filter((item) => item.id !== thread.id));
                  if (conversationId === thread.id) setConversationId(null);
                });
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
        {!conversations.length ? <p className="px-3 py-2 text-sm text-faint">No threads yet.</p> : null}
      </div>
      <div className="flex flex-col gap-1 border-t border-line p-3">
        <Button variant="ghost" className="justify-start" onClick={() => setFilesOpen(true)}>
          <FileText className="h-4 w-4" />
          Files
          <span className="ml-auto font-mono text-xs text-faint">{files.length}</span>
        </Button>
        <Button variant="ghost" className="justify-start" onClick={() => setMemoryOpen(true)}>
          Memory
          <span className="ml-auto font-mono text-xs text-faint">{memories.length}</span>
        </Button>
        <Link
          to="/observe"
          className="flex h-11 items-center gap-2 rounded-lg px-4 text-sm font-medium hover:bg-subtle"
        >
          <Activity className="h-4 w-4" />
          Observability
        </Link>
        <div className="px-2 py-2">
          <UserButton />
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-dvh overflow-hidden bg-bg text-fg">
      <aside className="hidden h-full shrink-0 border-r border-line md:block">{sidebar}</aside>
      {navOpen ? (
        <div className="fixed inset-0 z-30 md:hidden">
          <button type="button" className="absolute inset-0 bg-bg/70" aria-label="Close menu" onClick={() => setNavOpen(false)} />
          <div className="absolute inset-y-0 left-0 border-r border-line">{sidebar}</div>
        </div>
      ) : null}
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-col gap-3 border-b border-line px-4 py-3 md:h-16 md:flex-row md:items-center md:justify-between md:py-0">
          <div className="flex min-w-0 items-center gap-2">
            <Button variant="ghost" size="icon" className="md:hidden" aria-label="Open menu" onClick={() => setNavOpen(true)}>
              <Menu className="h-4 w-4" />
            </Button>
            <button
              type="button"
              className="truncate text-left text-sm font-medium"
              onClick={() => {
                if (!workspace) return;
                setEditName(workspace.name);
                setEditInstructions(workspace.instructions);
                setConfirmDelete(false);
                setEditOpen(true);
              }}
            >
              {workspace?.name ?? "Workspace"}
            </button>
          </div>
          <div className="flex items-center gap-1 rounded-full border border-line p-1">
            {(["auto", "fast", "deep"] as const).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setMode(item)}
                className={`h-9 rounded-full px-3 text-sm capitalize ${mode === item ? "bg-accent text-accent-fg" : "text-muted"}`}
              >
                {item}
              </button>
            ))}
          </div>
        </header>
        <div ref={scrollerRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-6">
          {booting ? (
            <div className="mx-auto max-w-3xl space-y-3">
              <div className="h-8 w-40 animate-pulse rounded-lg bg-subtle" />
              <div className="h-24 animate-pulse rounded-2xl bg-subtle" />
            </div>
          ) : messages.length ? (
            <Transcript messages={messages} running={running} />
          ) : (
            <div className="mx-auto flex min-h-full max-w-3xl flex-col justify-end gap-6 pb-6">
              <div>
                <h1 className="text-2xl font-medium tracking-tight">Research that shows its work.</h1>
                <p className="mt-2 max-w-xl text-sm text-muted">
                  This workspace keeps its own files, memory, and instructions. Ask something the agent can check.
                </p>
              </div>
              <div className="flex flex-col gap-2">
                {DEMOS.map((demo) => (
                  <button
                    key={demo.label}
                    type="button"
                    disabled={running}
                    onClick={() => void send(demo.text)}
                    className="rounded-2xl border border-line px-4 py-3 text-left hover:bg-elevated"
                  >
                    <span className="text-sm font-medium">{demo.label}</span>
                    <span className="mt-1 block text-sm text-muted">{demo.text}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="nexus-composer border-t border-line px-4 pt-3">
          {error ? <p className="mx-auto mb-2 max-w-3xl text-sm text-danger">{error}</p> : null}
          <form
            className="mx-auto flex max-w-3xl items-end gap-2 rounded-3xl border border-line bg-elevated p-2"
            onSubmit={(event) => {
              event.preventDefault();
              void send(draft);
            }}
          >
            <Textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void send(draft);
                }
              }}
              placeholder="Ask Nexus"
              rows={1}
              className="max-h-40 min-h-11 w-auto min-w-0 flex-1 border-0 bg-transparent py-2.5 focus-visible:ring-0"
              aria-label="Message"
            />
            {voiceOk ? (
              <Button type="button" variant="ghost" size="icon" aria-label="Dictate" onClick={dictate}>
                <Mic className={`h-4 w-4 ${listening ? "text-warn" : ""}`} />
              </Button>
            ) : null}
            <Button
              type="button"
              variant={speakReplies ? "secondary" : "ghost"}
              size="icon"
              aria-label="Speak replies"
              aria-pressed={speakReplies}
              onClick={() => {
                setSpeakReplies((value) => !value);
                if (speakReplies) window.speechSynthesis?.cancel();
              }}
            >
              <Volume2 className="h-4 w-4" />
            </Button>
            {running ? (
              <Button type="button" variant="secondary" size="icon" aria-label="Stop" onClick={() => abortRef.current?.abort()}>
                <Square className="h-4 w-4" />
              </Button>
            ) : (
              <Button type="submit" size="icon" aria-label="Send" disabled={!draft.trim()}>
                <span className="text-sm font-medium">Go</span>
              </Button>
            )}
          </form>
        </div>
      </section>

      <Dialog open={filesOpen} onOpenChange={setFilesOpen}>
        {filesOpen ? (
          <DialogContent title="Files">
            <p className="text-sm text-muted">Text files stay in this workspace. The agent reads them with read_file.</p>
            <input
              ref={fileRef}
              type="file"
              accept=".txt,.md,.json,.csv,.ts,.tsx,.js,.py,.html,.css,.yml,.yaml"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                void onUpload(file).catch((err: unknown) =>
                  setError(err instanceof Error ? err.message : "Couldn't store that file."),
                );
              }}
            />
            <Button type="button" className="mt-4" onClick={() => fileRef.current?.click()}>
              Upload text
            </Button>
            <ul className="mt-4 flex flex-col gap-2">
              {files.map((file) => (
                <li key={file.id} className="flex items-center gap-2 rounded-xl border border-line px-3 py-2">
                  <span className="min-w-0 flex-1 truncate text-sm">{file.name}</span>
                  <span className="font-mono text-xs text-faint">{formatBytes(file.bytes)}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${file.name}`}
                    className="grid h-9 w-9 place-items-center rounded-lg text-faint hover:bg-subtle"
                    onClick={() => {
                      void deleteFile({ data: { id: file.id } }).then(() =>
                        setFiles((prev) => prev.filter((item) => item.id !== file.id)),
                      );
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
              {!files.length ? <li className="text-sm text-faint">No files yet.</li> : null}
            </ul>
          </DialogContent>
        ) : null}
      </Dialog>

      <Dialog open={memoryOpen} onOpenChange={setMemoryOpen}>
        {memoryOpen ? (
          <DialogContent title="Memory">
            <p className="text-sm text-muted">Facts ranked later by a portable vector, not an extension.</p>
            <form
              className="mt-4 flex flex-col gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!workspaceId || !memoryDraft.trim()) return;
                void addMemory({ data: { workspaceId, content: memoryDraft } })
                  .then(() => listMemories({ data: { workspaceId } }))
                  .then((rows) => {
                    setMemories(rows);
                    setMemoryDraft("");
                  })
                  .catch((err: unknown) => setError(err instanceof Error ? err.message : "Couldn't save that."));
              }}
            >
              <Textarea value={memoryDraft} onChange={(event) => setMemoryDraft(event.target.value)} placeholder="A fact worth keeping" />
              <Button type="submit">Remember</Button>
            </form>
            <ul className="mt-4 flex flex-col gap-2">
              {memories.map((memory) => (
                <li key={memory.id} className="rounded-xl border border-line p-3">
                  <p className="text-sm">{memory.content}</p>
                  <div className="mt-2 flex items-center justify-between">
                    <span className="font-mono text-xs text-faint">{memory.source}</span>
                    <button
                      type="button"
                      className="text-sm text-muted hover:text-fg"
                      onClick={() => {
                        void deleteMemory({ data: { id: memory.id } }).then(() =>
                          setMemories((prev) => prev.filter((item) => item.id !== memory.id)),
                        );
                      }}
                    >
                      Forget
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </DialogContent>
        ) : null}
      </Dialog>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        {editOpen ? (
          <DialogContent title="Workspace">
            <form
              className="flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (!workspaceId) return;
                void updateWorkspace({ data: { id: workspaceId, name: editName, instructions: editInstructions } })
                  .then(() => listWorkspaces())
                  .then((rows) => {
                    setWorkspaces(rows);
                    setEditOpen(false);
                  })
                  .catch((err: unknown) => setError(err instanceof Error ? err.message : "Couldn't save."));
              }}
            >
              <label className="text-sm text-muted" htmlFor="ws-name">Name</label>
              <Input id="ws-name" value={editName} onChange={(event) => setEditName(event.target.value)} />
              <label className="text-sm text-muted" htmlFor="ws-instructions">Instructions</label>
              <Textarea id="ws-instructions" value={editInstructions} onChange={(event) => setEditInstructions(event.target.value)} />
              <Button type="submit">Save</Button>
            </form>
            {confirmDelete ? (
              <div className="mt-4 flex flex-col gap-2">
                <p className="text-sm text-muted">This deletes threads, files, and memory in this workspace.</p>
                <Button
                  type="button"
                  variant="danger"
                  onClick={() => {
                    if (!workspaceId) return;
                    void deleteWorkspace({ data: { id: workspaceId } })
                      .then(() => listWorkspaces())
                      .then((rows) => {
                        setWorkspaces(rows);
                        setWorkspaceId(rows[0]?.id ?? null);
                        setEditOpen(false);
                      });
                  }}
                >
                  Delete workspace
                </Button>
              </div>
            ) : (
              <button type="button" className="mt-4 text-sm text-danger" onClick={() => setConfirmDelete(true)}>
                Delete workspace
              </button>
            )}
          </DialogContent>
        ) : null}
      </Dialog>

      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        {newOpen ? (
          <DialogContent title="New workspace">
            <form
              className="flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                const name = newName.trim();
                if (!name) return;
                void createWorkspace({ data: { name, instructions: "" } }).then((created) => {
                  setWorkspaces((prev) => [created, ...prev]);
                  setNewName("");
                  setNewOpen(false);
                  selectWorkspace(created.id);
                });
              }}
            >
              <label className="text-sm text-muted" htmlFor="new-ws">Name</label>
              <Input id="new-ws" value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="Field notes" />
              <Button type="submit">Create</Button>
            </form>
          </DialogContent>
        ) : null}
      </Dialog>
    </div>
  );
}
