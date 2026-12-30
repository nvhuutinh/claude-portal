"use client";

import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Attachment, ChatStreamEvent, ChatTurn } from "@/lib/chat-types";
import {
  IMAGE_MEDIA_TYPES,
  MAX_ATTACHMENTS,
  MAX_BINARY_BYTES,
  MAX_TEXT_CHARS,
  OFFICE_EXTENSIONS,
} from "@/lib/chat-types";

const ACCEPT =
  ".png,.jpg,.jpeg,.gif,.webp,.pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,.json,.ts,.tsx,.js,.py,image/*,application/pdf";

function extensionOf(name: string): string {
  return name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
}

/** base64 of an ArrayBuffer, no data: prefix. */
function toBase64(buffer: ArrayBuffer): string {
  let binary = "";
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** Reads a File into an Attachment, or throws a human-readable message. */
async function readAttachment(file: File): Promise<Attachment> {
  const ext = extensionOf(file.name);
  const isImage = (IMAGE_MEDIA_TYPES as readonly string[]).includes(file.type);
  const isPdf = file.type === "application/pdf" || ext === "pdf";
  const office = OFFICE_EXTENSIONS[ext];

  if (isImage || isPdf || office) {
    if (file.size > MAX_BINARY_BYTES) {
      throw new Error(`${file.name} is larger than 10 MB.`);
    }
    const data = toBase64(await file.arrayBuffer());
    if (isImage) {
      return { kind: "image", name: file.name, mediaType: file.type, data };
    }
    if (isPdf) return { kind: "pdf", name: file.name, data };
    return { kind: "office", name: file.name, fileType: office, data };
  }

  // Everything else is treated as a text file.
  const text = await file.text();
  if (text.length > MAX_TEXT_CHARS) {
    throw new Error(`${file.name} has too much text.`);
  }
  return { kind: "text", name: file.name, text };
}

function attachmentLabel(a: Attachment): string {
  if (a.kind === "image") return a.name;
  if (a.kind === "pdf") return `📄 ${a.name}`;
  if (a.kind === "office") return `📎 ${a.name}`;
  return `📝 ${a.name}`;
}

type Conversation = {
  id: string;
  title: string;
  messages: ChatTurn[];
  updatedAt: number;
  /** Claude Code CLI session id for --resume on follow-up turns. */
  cliSessionId?: string | null;
};

const STORAGE_KEY = "claude-portal.conversations.v1";

function loadConversations(): Conversation[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function titleFrom(text: string): string {
  const line = text.trim().split("\n")[0];
  return line.length > 48 ? line.slice(0, 48) + "…" : line;
}

function stopNotice(stopReason: string | null): string {
  if (stopReason === "max_tokens") {
    return "The reply hit the length limit and was cut off. Ask it to continue.";
  }
  if (stopReason === "refusal") {
    return "Claude declined to answer this request.";
  }
  return "";
}

export default function Chat() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [notice, setNotice] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [pending, setPending] = useState<Attachment[]>([]);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const active = conversations.find((c) => c.id === activeId) ?? null;
  const messages = active?.messages ?? [];

  // History lives in this browser only (localStorage), read once after mount.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setConversations(loadConversations());
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!loaded || streaming) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations));
    } catch {
      // Storage full or blocked: the chat still works for this session.
    }
  }, [conversations, loaded, streaming]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [messages, thinking, notice]);

  function onScroll() {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottomRef.current =
      el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }

  function updateConversation(
    id: string,
    change: (conversation: Conversation) => Conversation,
  ) {
    setConversations((all) => all.map((c) => (c.id === id ? change(c) : c)));
  }

  function appendToReply(id: string, text: string) {
    updateConversation(id, (c) => {
      const last = c.messages[c.messages.length - 1];
      return {
        ...c,
        messages: [
          ...c.messages.slice(0, -1),
          { ...last, content: last.content + text },
        ],
      };
    });
  }

  function newChat() {
    if (streaming) return;
    setActiveId(null);
    setNotice("");
    setSidebarOpen(false);
  }

  function openChat(id: string) {
    if (streaming) return;
    setActiveId(id);
    setNotice("");
    setSidebarOpen(false);
    stickToBottomRef.current = true;
  }

  function deleteChat(id: string) {
    if (streaming) return;
    setConversations((all) => all.filter((c) => c.id !== id));
    if (activeId === id) setActiveId(null);
  }

  async function logout() {
    await fetch("/api/logout", { method: "POST" }).catch(() => {});
    window.location.assign("/login");
  }

  async function addFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setNotice("");
    const room = MAX_ATTACHMENTS - pending.length;
    const picked = Array.from(files).slice(0, Math.max(0, room));
    if (files.length > picked.length) {
      setNotice(`You can attach up to ${MAX_ATTACHMENTS} files per message.`);
    }
    for (const file of picked) {
      try {
        const attachment = await readAttachment(file);
        setPending((all) => [...all, attachment]);
      } catch (error) {
        setNotice(error instanceof Error ? error.message : "Could not read a file.");
      }
    }
  }

  function removePending(index: number) {
    setPending((all) => all.filter((_, i) => i !== index));
  }

  async function send() {
    const text = input.trim();
    const attachments = pending;
    if ((text === "" && attachments.length === 0) || streaming) return;

    const id = active?.id ?? crypto.randomUUID();
    const userTurn: ChatTurn = {
      role: "user",
      content: text,
      ...(attachments.length > 0 ? { attachments } : {}),
    };
    const history: ChatTurn[] = [
      ...messages.filter((m) => m.content.trim() !== "" || m.attachments?.length),
      userTurn,
    ];
    const withReply: ChatTurn[] = [...history, { role: "assistant", content: "" }];

    if (active) {
      updateConversation(id, (c) => ({
        ...c,
        messages: withReply,
        updatedAt: Date.now(),
      }));
    } else {
      setConversations((all) => [
        {
          id,
          title: titleFrom(text || attachments[0]?.name || "New chat"),
          messages: withReply,
          updatedAt: Date.now(),
        },
        ...all,
      ]);
      setActiveId(id);
    }

    setInput("");
    setPending([]);
    setNotice("");
    setStreaming(true);
    setThinking(true);
    stickToBottomRef.current = true;

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const existing = conversations.find((c) => c.id === id);
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: history,
          cliSessionId: existing?.cliSessionId ?? null,
        }),
        signal: controller.signal,
      });

      if (res.status === 401) {
        window.location.assign("/login");
        return;
      }
      if (!res.ok || !res.body) {
        const detail = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        setNotice(detail?.error ?? `The server returned an error (${res.status}).`);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finished = false;

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line) continue;
          const event = JSON.parse(line) as ChatStreamEvent;
          if (event.type === "text") {
            setThinking(false);
            appendToReply(id, event.text);
          } else if (event.type === "thinking") {
            setThinking(true);
          } else if (event.type === "done") {
            finished = true;
            if (event.cliSessionId) {
              updateConversation(id, (c) => ({
                ...c,
                cliSessionId: event.cliSessionId,
              }));
            }
            setNotice(stopNotice(event.stopReason));
          } else if (event.type === "error") {
            finished = true;
            setNotice(event.message);
          }
        }
      }
      if (!finished) setNotice("The connection closed before the reply finished.");
    } catch (error) {
      const stopped = error instanceof DOMException && error.name === "AbortError";
      if (!stopped) setNotice("Could not reach the server.");
    } finally {
      abortRef.current = null;
      setStreaming(false);
      setThinking(false);
    }
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    // isComposing: don't send while an IME (Vietnamese, Chinese…) is mid-word.
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  }

  const sorted = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <div className="flex h-full min-h-0 flex-1">
      <aside
        className={`${
          sidebarOpen ? "flex" : "hidden"
        } absolute inset-y-0 left-0 z-10 w-72 flex-col border-r border-line bg-sidebar md:static md:flex`}
      >
        <div className="p-3">
          <button
            onClick={newChat}
            disabled={streaming}
            className="w-full rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            + New chat
          </button>
        </div>
        <nav className="min-h-0 flex-1 overflow-y-auto px-2">
          {sorted.map((c) => (
            <div
              key={c.id}
              className={`group flex items-center rounded-lg ${
                c.id === activeId ? "bg-line" : "hover:bg-line/60"
              }`}
            >
              <button
                onClick={() => openChat(c.id)}
                className="min-w-0 flex-1 truncate px-3 py-2 text-left text-sm"
                title={c.title}
              >
                {c.title}
              </button>
              <button
                onClick={() => deleteChat(c.id)}
                aria-label={`Delete chat: ${c.title}`}
                className="px-2 text-muted opacity-0 hover:text-red-600 group-hover:opacity-100 focus:opacity-100"
              >
                ×
              </button>
            </div>
          ))}
          {loaded && sorted.length === 0 && (
            <p className="px-3 py-2 text-sm text-muted">No chats yet.</p>
          )}
        </nav>
        <div className="border-t border-line p-3">
          <button onClick={logout} className="text-sm text-muted hover:text-foreground">
            Sign out
          </button>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-line px-4 py-2 md:hidden">
          <button
            onClick={() => setSidebarOpen((open) => !open)}
            aria-label="Toggle chat list"
            className="rounded-md border border-line px-2 py-1 text-sm"
          >
            ☰
          </button>
          <span className="truncate text-sm font-medium">
            {active?.title ?? "New chat"}
          </span>
        </header>

        <div
          ref={scrollRef}
          onScroll={onScroll}
          onClick={() => setSidebarOpen(false)}
          className="min-h-0 flex-1 overflow-y-auto"
        >
          <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8">
            {messages.length === 0 && (
              <h1 className="mt-24 text-center text-2xl font-semibold text-muted">
                How can I help you today?
              </h1>
            )}

            {messages.map((m, i) =>
              m.role === "user" ? (
                <div key={i} className="flex max-w-[85%] flex-col items-end gap-2 self-end">
                  {m.attachments && m.attachments.length > 0 && (
                    <div className="flex flex-wrap justify-end gap-2">
                      {m.attachments.map((a, j) =>
                        a.kind === "image" ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            key={j}
                            src={`data:${a.mediaType};base64,${a.data}`}
                            alt={a.name}
                            className="max-h-40 rounded-lg border border-line"
                          />
                        ) : (
                          <span
                            key={j}
                            className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs"
                          >
                            {attachmentLabel(a)}
                          </span>
                        ),
                      )}
                    </div>
                  )}
                  {m.content !== "" && (
                    <div className="whitespace-pre-wrap break-words rounded-2xl bg-sidebar px-4 py-2.5">
                      {m.content}
                    </div>
                  )}
                </div>
              ) : (
                m.content !== "" && (
                  <div key={i} className="markdown">
                    <Markdown remarkPlugins={[remarkGfm]}>{m.content}</Markdown>
                  </div>
                )
              ),
            )}

            {streaming && thinking && (
              <p className="animate-pulse text-sm text-muted">Thinking…</p>
            )}
            {notice && (
              <p className="rounded-lg border border-line bg-surface px-3 py-2 text-sm text-muted">
                {notice}
              </p>
            )}
          </div>
        </div>

        <div className="px-4 pb-4">
          <div className="mx-auto max-w-3xl rounded-2xl border border-line bg-surface p-2 shadow-sm focus-within:border-accent">
            {pending.length > 0 && (
              <div className="flex flex-wrap gap-2 px-1 pb-2">
                {pending.map((a, i) => (
                  <span
                    key={i}
                    className="flex items-center gap-1.5 rounded-lg border border-line bg-background px-2.5 py-1 text-xs"
                  >
                    {attachmentLabel(a)}
                    <button
                      onClick={() => removePending(i)}
                      aria-label={`Remove ${a.name}`}
                      className="text-muted hover:text-red-600"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="flex items-end gap-2">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ACCEPT}
                className="hidden"
                onChange={(e) => {
                  void addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={streaming}
                aria-label="Attach files"
                title="Attach files"
                className="rounded-xl border border-line px-3 py-2 text-sm disabled:opacity-40"
              >
                +
              </button>
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={onKeyDown}
                rows={1}
                autoFocus
                placeholder="Message Claude…"
                className="max-h-52 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 outline-none [field-sizing:content]"
              />
              {streaming ? (
                <button
                  onClick={() => abortRef.current?.abort()}
                  className="rounded-xl border border-line px-4 py-2 text-sm font-medium"
                >
                  Stop
                </button>
              ) : (
                <button
                  onClick={() => void send()}
                  disabled={input.trim() === "" && pending.length === 0}
                  className="rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
                >
                  Send
                </button>
              )}
            </div>
          </div>
          <p className="mx-auto mt-2 max-w-3xl text-center text-xs text-muted">
            Chats are saved in this browser only.
          </p>
        </div>
      </main>
    </div>
  );
}
