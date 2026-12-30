import { cookies } from "next/headers";
import type { Attachment, ChatStreamEvent, ChatTurn } from "@/lib/chat-types";
import {
  IMAGE_MEDIA_TYPES,
  MAX_ATTACHMENTS,
  MAX_BINARY_BYTES,
  MAX_TEXT_CHARS,
} from "@/lib/chat-types";
import { runClaude } from "@/lib/claude-cli";
import { SESSION_COOKIE, isValidSessionToken } from "@/lib/session";

export const maxDuration = 300;

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

function base64Bytes(data: string): number {
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return Math.floor((data.length * 3) / 4) - padding;
}

function parseAttachments(raw: unknown): Attachment[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return null;
  const out: Attachment[] = [];
  for (const item of raw) {
    const a = (item ?? {}) as Record<string, unknown>;
    const name = typeof a.name === "string" ? a.name : "";
    if (!name) return null;
    if (a.kind === "image") {
      if (typeof a.mediaType !== "string") return null;
      if (!(IMAGE_MEDIA_TYPES as readonly string[]).includes(a.mediaType)) return null;
      if (typeof a.data !== "string" || !BASE64.test(a.data)) return null;
      if (base64Bytes(a.data) > MAX_BINARY_BYTES) return null;
      out.push({ kind: "image", name, mediaType: a.mediaType, data: a.data });
    } else if (a.kind === "pdf") {
      if (typeof a.data !== "string" || !BASE64.test(a.data)) return null;
      if (base64Bytes(a.data) > MAX_BINARY_BYTES) return null;
      out.push({ kind: "pdf", name, data: a.data });
    } else if (a.kind === "office") {
      if (a.fileType !== "docx" && a.fileType !== "xlsx" && a.fileType !== "pptx") {
        return null;
      }
      if (typeof a.data !== "string" || !BASE64.test(a.data)) return null;
      if (base64Bytes(a.data) > MAX_BINARY_BYTES) return null;
      out.push({ kind: "office", name, fileType: a.fileType, data: a.data });
    } else if (a.kind === "text") {
      if (typeof a.text !== "string") return null;
      if (a.text.length > MAX_TEXT_CHARS) return null;
      out.push({ kind: "text", name, text: a.text });
    } else {
      return null;
    }
  }
  return out;
}

type ChatBody = {
  messages?: unknown;
  cliSessionId?: unknown;
};

function parseRequest(body: unknown): {
  turns: ChatTurn[];
  cliSessionId: string | null;
} | null {
  const raw = body as ChatBody | null;
  if (!raw || typeof raw !== "object") return null;

  const cliSessionId =
    typeof raw.cliSessionId === "string" && raw.cliSessionId.trim()
      ? raw.cliSessionId.trim()
      : null;

  const list = raw.messages;
  if (!Array.isArray(list) || list.length === 0) return null;

  const turns: ChatTurn[] = [];
  let attachmentCount = 0;
  for (const item of list) {
    const { role, content } = (item ?? {}) as Record<string, unknown>;
    if (role !== "user" && role !== "assistant") return null;
    if (typeof content !== "string") return null;

    if (role === "assistant") {
      if (content.trim() === "") return null;
      turns.push({ role, content });
      continue;
    }

    const attachments = parseAttachments(
      (item as Record<string, unknown>).attachments,
    );
    if (!attachments) return null;
    attachmentCount += attachments.length;
    if (content.trim() === "" && attachments.length === 0) return null;
    turns.push(
      attachments.length > 0 ? { role, content, attachments } : { role, content },
    );
  }

  if (turns[0].role !== "user" || turns[turns.length - 1].role !== "user") {
    return null;
  }
  if (attachmentCount > MAX_ATTACHMENTS) return null;
  return { turns, cliSessionId };
}

export async function POST(request: Request) {
  const cookieStore = await cookies();
  if (!(await isValidSessionToken(cookieStore.get(SESSION_COOKIE)?.value))) {
    return Response.json({ error: "Not signed in" }, { status: 401 });
  }

  const parsed = parseRequest(await request.json().catch(() => null));
  if (!parsed) {
    return Response.json({ error: "Invalid messages" }, { status: 400 });
  }

  const lastUser = parsed.turns[parsed.turns.length - 1];
  if (lastUser.role !== "user") {
    return Response.json({ error: "Invalid messages" }, { status: 400 });
  }

  let prompt = lastUser.content;
  if (!parsed.cliSessionId && parsed.turns.length > 1) {
    const prior = parsed.turns.slice(0, -1);
    const transcript = prior
      .map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.content}`)
      .join("\n\n");
    prompt = `Previous conversation:\n\n${transcript}\n\nUser: ${lastUser.content}`;
  }

  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: ChatStreamEvent) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        } catch {
          /* client gone */
        }
      };

      try {
        const meta = await runClaude(
          {
            prompt,
            resumeSessionId: parsed.cliSessionId,
            attachments: lastUser.attachments,
            signal: request.signal,
          },
          send,
        );

        if (!request.signal.aborted) {
          send({
            type: "done",
            stopReason: meta.isError ? "error" : "end_turn",
            model: process.env.CLAUDE_MODEL || "claude-code",
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cliSessionId: meta.sessionId,
            costUsd: meta.costUsd,
            durationMs: meta.durationMs,
          });
        }
      } catch (error) {
        if (!request.signal.aborted) {
          const message =
            error instanceof Error ? error.message : "Unexpected server error.";
          console.error("chat route failed", error);
          send({ type: "error", message });
        }
      } finally {
        try {
          controller.close();
        } catch {
          /* closed */
        }
      }
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
