/**
 * Spawn Claude Code CLI (subscription login) and stream its stream-json
 * events into the portal's NDJSON chat protocol.
 *
 * Requires `claude` on PATH and an interactive login already completed on
 * the server (`claude` once → browser / device code).
 */

import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import { createInterface } from "node:readline";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import type { Attachment, ChatStreamEvent } from "@/lib/chat-types";

const CLAUDE_BIN = process.env.CLAUDE_BIN || "claude";
const WORKDIR = process.env.CLAUDE_WORKDIR || join(process.cwd(), "data", "workspace");
const MAX_TURNS = Number(process.env.CLAUDE_MAX_TURNS || "8");

export type ClaudeRunOptions = {
  /** Latest user message text (required). */
  prompt: string;
  /** Optional Claude Code session id to --resume. */
  resumeSessionId?: string | null;
  /** Attachments for this turn only (written to a temp folder). */
  attachments?: Attachment[];
  /** Abort when the HTTP client disconnects. */
  signal?: AbortSignal;
};

export type ClaudeRunResult = {
  sessionId: string | null;
  costUsd: number | null;
  durationMs: number | null;
  isError: boolean;
};

function systemPrompt(): string {
  const today = new Date().toISOString().slice(0, 10);
  return [
    "You are Claude, a helpful assistant in a private chat portal.",
    "Answer in the language the user writes in. Use Markdown where it helps readability.",
    "You may read files the user attached (paths are given in the message).",
    "Do not modify the host system unless the user clearly asks you to.",
    `Today's date is ${today}.`,
  ].join(" ");
}

/** Decode base64 attachment data into a buffer. */
function fromBase64(data: string): Buffer {
  return Buffer.from(data, "base64");
}

/**
 * Write attachments into a unique temp directory under WORKDIR so Claude can
 * Read them. Returns the directory path and a human prompt fragment listing files.
 */
async function materializeAttachments(
  attachments: Attachment[],
): Promise<{ dir: string; promptExtra: string }> {
  const dir = join(WORKDIR, "uploads", randomUUID());
  await mkdir(dir, { recursive: true });
  const lines: string[] = [];

  for (const a of attachments) {
    const safe = a.name.replace(/[^\w.\-()+ ]+/g, "_").slice(0, 120) || "file";
    const path = join(dir, safe);

    if (a.kind === "text") {
      await writeFile(path, a.text, "utf8");
      lines.push(`- Text file: ${path}`);
    } else if (a.kind === "image" || a.kind === "pdf" || a.kind === "office") {
      await writeFile(path, fromBase64(a.data));
      lines.push(`- ${a.kind.toUpperCase()} file: ${path}`);
    }
  }

  const promptExtra =
    lines.length === 0
      ? ""
      : [
          "",
          "The user attached these files (read them with the Read tool if useful):",
          ...lines,
        ].join("\n");

  return { dir, promptExtra };
}

function buildArgs(opts: {
  resumeSessionId?: string | null;
}): string[] {
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--max-turns",
    String(Number.isFinite(MAX_TURNS) && MAX_TURNS > 0 ? MAX_TURNS : 8),
    // Auto-approve tool use so headless runs don't hang on prompts.
    "--permission-mode",
    process.env.CLAUDE_PERMISSION_MODE || "acceptEdits",
    "--append-system-prompt",
    systemPrompt(),
  ];

  if (opts.resumeSessionId) {
    args.push("--resume", opts.resumeSessionId);
  }

  // Optional model override (subscription still applies).
  if (process.env.CLAUDE_MODEL) {
    args.push("--model", process.env.CLAUDE_MODEL);
  }

  return args;
}

/**
 * Extract incremental text from a Claude Code stream-json line.
 * Event shapes vary by version; we handle the common ones.
 */
function extractTextDelta(event: Record<string, unknown>): string | null {
  const type = event.type;

  // Partial message streaming (with --include-partial-messages)
  if (type === "stream_event" || type === "content_block_delta") {
    const delta = (event.delta ?? event.event) as Record<string, unknown> | undefined;
    if (delta && typeof delta === "object") {
      const inner = (delta as { delta?: { type?: string; text?: string }; type?: string; text?: string });
      if (inner.delta?.type === "text_delta" && typeof inner.delta.text === "string") {
        return inner.delta.text;
      }
      if (inner.type === "text_delta" && typeof inner.text === "string") {
        return inner.text;
      }
    }
  }

  if (type === "content_block_delta") {
    const delta = event.delta as { type?: string; text?: string } | undefined;
    if (delta?.type === "text_delta" && typeof delta.text === "string") {
      return delta.text;
    }
  }

  return null;
}

function extractAssistantText(event: Record<string, unknown>): string | null {
  if (event.type !== "assistant") return null;
  const message = event.message as { content?: unknown } | undefined;
  if (!message || !Array.isArray(message.content)) return null;
  const parts: string[] = [];
  for (const block of message.content) {
    const b = block as { type?: string; text?: string };
    if (b?.type === "text" && typeof b.text === "string") parts.push(b.text);
  }
  return parts.length ? parts.join("") : null;
}

function isThinkingEvent(event: Record<string, unknown>): boolean {
  if (event.type === "content_block_start") {
    const block = event.content_block as { type?: string } | undefined;
    return block?.type === "thinking";
  }
  return false;
}

/**
 * Run Claude Code CLI and invoke `onEvent` for each portal ChatStreamEvent.
 * Returns metadata from the final `result` message.
 */
export async function runClaude(
  opts: ClaudeRunOptions,
  onEvent: (event: ChatStreamEvent) => void,
): Promise<ClaudeRunResult> {
  await mkdir(WORKDIR, { recursive: true });

  let uploadDir: string | null = null;
  let prompt = opts.prompt;
  if (opts.attachments?.length) {
    const material = await materializeAttachments(opts.attachments);
    uploadDir = material.dir;
    prompt = `${opts.prompt}${material.promptExtra}`;
  }

  const args = buildArgs({ resumeSessionId: opts.resumeSessionId });
  // Prompt as a final positional argument (also works via stdin).
  args.push(prompt);

  let child: ChildProcessByStdio<null, Readable, Readable>;
  try {
    child = spawn(CLAUDE_BIN, args, {
      cwd: WORKDIR,
      env: {
        ...process.env,
        // Avoid nested-session detection if the portal itself runs under Claude.
        CLAUDECODE: "",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to start the Claude Code CLI.";
    onEvent({
      type: "error",
      message: `${message} Is \`claude\` installed and on PATH?`,
    });
    return { sessionId: null, costUsd: null, durationMs: null, isError: true };
  }

  const result: ClaudeRunResult = {
    sessionId: null,
    costUsd: null,
    durationMs: null,
    isError: false,
  };

  let emittedAnyText = false;
  let lastAssistantSnapshot = "";

  const onAbort = () => {
    try {
      child.kill("SIGINT");
    } catch {
      /* already exited */
    }
  };
  if (opts.signal) {
    if (opts.signal.aborted) onAbort();
    else opts.signal.addEventListener("abort", onAbort, { once: true });
  }

  const stdout = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const stderrChunks: string[] = [];
  child.stderr.on("data", (chunk: Buffer) => {
    stderrChunks.push(chunk.toString("utf8"));
  });

  for await (const line of stdout) {
    if (!line.trim()) continue;
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    // Capture session id early (system init) and on final result.
    const sid =
      (typeof event.session_id === "string" && event.session_id) ||
      (typeof event.conversation_id === "string" && event.conversation_id) ||
      null;
    if (sid) result.sessionId = sid;

    if (isThinkingEvent(event)) {
      onEvent({ type: "thinking" });
      continue;
    }

    const delta = extractTextDelta(event);
    if (delta) {
      emittedAnyText = true;
      onEvent({ type: "text", text: delta });
      continue;
    }

    // Some builds only emit full assistant messages (no partial deltas).
    const full = extractAssistantText(event);
    if (full !== null) {
      // Prefer deltas when available; otherwise stream the snapshot once.
      if (!emittedAnyText) {
        const next = full.startsWith(lastAssistantSnapshot)
          ? full.slice(lastAssistantSnapshot.length)
          : full;
        if (next) {
          emittedAnyText = true;
          onEvent({ type: "text", text: next });
        }
      }
      lastAssistantSnapshot = full;
      continue;
    }

    if (event.type === "result") {
      result.sessionId =
        (typeof event.session_id === "string" && event.session_id) || result.sessionId;
      result.costUsd =
        typeof event.total_cost_usd === "number"
          ? event.total_cost_usd
          : typeof event.cost_usd === "number"
            ? event.cost_usd
            : null;
      result.durationMs =
        typeof event.duration_ms === "number" ? event.duration_ms : null;
      result.isError = Boolean(event.is_error);

      // Fallback: if we never saw streaming text, use result.result.
      if (!emittedAnyText && typeof event.result === "string" && event.result) {
        onEvent({ type: "text", text: event.result });
        emittedAnyText = true;
      }

      if (result.isError) {
        const errText =
          (typeof event.result === "string" && event.result) ||
          (typeof event.error === "string" && event.error) ||
          "Claude Code reported an error.";
        onEvent({ type: "error", message: errText });
      }
    }
  }

  const exitCode: number = await new Promise((resolve) => {
    child.on("close", (code) => resolve(code ?? 1));
  });

  if (opts.signal) {
    opts.signal.removeEventListener("abort", onAbort);
  }

  if (uploadDir) {
    // Best-effort cleanup of this turn's uploads.
    rm(uploadDir, { recursive: true, force: true }).catch(() => {});
  }

  if (exitCode !== 0 && !result.isError && !opts.signal?.aborted) {
    const stderr = stderrChunks.join("").trim();
    const hint = stderr
      ? stderr.slice(0, 500)
      : `claude exited with code ${exitCode}. Make sure you are logged in (\`claude\` in a terminal) and the binary is on PATH.`;
    onEvent({ type: "error", message: hint });
    result.isError = true;
  }

  return result;
}

/** Quick check: is the CLI present and authenticated enough to answer? */
export async function checkClaudeCli(): Promise<{
  ok: boolean;
  version: string | null;
  message: string;
}> {
  return new Promise((resolve) => {
    const child = spawn(CLAUDE_BIN, ["--version"], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, CLAUDECODE: "" },
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (c: Buffer) => {
      out += c.toString("utf8");
    });
    child.stderr.on("data", (c: Buffer) => {
      err += c.toString("utf8");
    });
    child.on("error", (e) => {
      resolve({
        ok: false,
        version: null,
        message: `Cannot run \`${CLAUDE_BIN}\`: ${e.message}. Install Claude Code CLI and ensure it is on PATH.`,
      });
    });
    child.on("close", (code) => {
      const text = (out || err).trim();
      if (code === 0) {
        resolve({
          ok: true,
          version: text.split("\n")[0] || text || "unknown",
          message: "Claude Code CLI is available.",
        });
      } else {
        resolve({
          ok: false,
          version: null,
          message:
            text ||
            `\`claude --version\` failed (exit ${code}). Install and log in with the Claude Code CLI.`,
        });
      }
    });
  });
}
