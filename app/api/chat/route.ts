import Anthropic from "@anthropic-ai/sdk";
import { cookies } from "next/headers";
import type { Attachment, ChatStreamEvent, ChatTurn } from "@/lib/chat-types";
import {
  IMAGE_MEDIA_TYPES,
  MAX_ATTACHMENTS,
  MAX_BINARY_BYTES,
  MAX_TEXT_CHARS,
  OFFICE_EXTENSIONS,
} from "@/lib/chat-types";
import { KEY_COOKIE, resolveApiKey } from "@/lib/api-key";
import { officeToMarkdown } from "@/lib/office";
import { SESSION_COOKIE, isValidSessionToken } from "@/lib/session";

type MessageParam = Anthropic.Beta.BetaMessageParam;
type ContentBlock = Anthropic.Beta.BetaContentBlockParam;

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** Decoded byte length of a base64 string, without allocating a Buffer. */
function base64Bytes(data: string): number {
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return Math.floor((data.length * 3) / 4) - padding;
}

// Long answers stream for a while; this is the ceiling Vercel applies.
export const maxDuration = 300;

const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-6";

function systemPrompt(): string {
  const today = new Date().toISOString().slice(0, 10);
  return [
    "You are Claude, a helpful assistant in a private chat portal.",
    "Answer in the language the user writes in. Use Markdown where it helps readability.",
    `Today's date is ${today}.`,
  ].join(" ");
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

function parseTurns(body: unknown): ChatTurn[] | null {
  const raw = (body as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const turns: ChatTurn[] = [];
  let attachmentCount = 0;
  for (const item of raw) {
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
    // A user turn needs either text or at least one file.
    if (content.trim() === "" && attachments.length === 0) return null;
    turns.push(
      attachments.length > 0 ? { role, content, attachments } : { role, content },
    );
  }
  if (turns[0].role !== "user" || turns[turns.length - 1].role !== "user") {
    return null;
  }
  if (attachmentCount > MAX_ATTACHMENTS) return null;
  return turns;
}

/** Builds the API message array, extracting Office files to Markdown. */
async function buildMessages(turns: ChatTurn[]): Promise<MessageParam[]> {
  const messages: MessageParam[] = [];
  for (const turn of turns) {
    if (turn.role === "assistant" || !turn.attachments?.length) {
      messages.push({ role: turn.role, content: turn.content });
      continue;
    }

    const blocks: ContentBlock[] = [];
    // Images and PDFs first, then extracted-file text, then the user's message.
    for (const a of turn.attachments) {
      if (a.kind === "image") {
        blocks.push({
          type: "image",
          source: { type: "base64", media_type: a.mediaType as "image/png", data: a.data },
        });
      } else if (a.kind === "pdf") {
        blocks.push({
          type: "document",
          source: { type: "base64", media_type: "application/pdf", data: a.data },
          title: a.name,
        });
      }
    }
    for (const a of turn.attachments) {
      if (a.kind === "text") {
        blocks.push({ type: "text", text: `Attached file "${a.name}":\n\n${a.text}` });
      } else if (a.kind === "office") {
        let extracted: string;
        try {
          extracted = await officeToMarkdown(a.data, a.fileType);
        } catch {
          extracted = "(the server could not read this file)";
        }
        blocks.push({
          type: "text",
          text: `Attached ${a.fileType.toUpperCase()} file "${a.name}" (converted to Markdown):\n\n${extracted}`,
        });
      }
    }
    if (turn.content.trim() !== "") {
      blocks.push({ type: "text", text: turn.content });
    }
    messages.push({ role: "user", content: blocks });
  }
  return messages;
}

function describeError(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) {
    return "The server's Anthropic API key was rejected. Check ANTHROPIC_API_KEY.";
  }
  if (error instanceof Anthropic.PermissionDeniedError) {
    return "The API key is not allowed to use this model.";
  }
  if (error instanceof Anthropic.RateLimitError) {
    return "Rate limited by the Claude API. Try again in a moment.";
  }
  if (error instanceof Anthropic.BadRequestError) {
    return `The Claude API rejected the request: ${error.message}`;
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return "Could not reach the Claude API.";
  }
  if (error instanceof Anthropic.APIError) {
    return `Claude API error ${error.status ?? ""}: ${error.message}`;
  }
  return error instanceof Error ? error.message : "Unexpected server error.";
}

export async function POST(request: Request) {
  const cookieStore = await cookies();
  if (!(await isValidSessionToken(cookieStore.get(SESSION_COOKIE)?.value))) {
    return Response.json({ error: "Not signed in" }, { status: 401 });
  }

  const turns = parseTurns(await request.json().catch(() => null));
  if (!turns) {
    return Response.json({ error: "Invalid messages" }, { status: 400 });
  }

  const { key } = await resolveApiKey(cookieStore.get(KEY_COOKIE)?.value);
  if (!key) {
    return Response.json(
      { error: "No API key set. Open /admin to add your Console API key." },
      { status: 500 },
    );
  }
  const client = new Anthropic({ apiKey: key });

  let apiMessages: MessageParam[];
  try {
    apiMessages = await buildMessages(turns);
  } catch {
    return Response.json({ error: "Could not process an attachment." }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: ChatStreamEvent) =>
        controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));

      try {
        const stream = client.beta.messages.stream(
          {
            model: MODEL,
            max_tokens: 64000,
            system: systemPrompt(),
            messages: apiMessages,
            output_config: { effort: "medium" },
            // Caches the conversation so far; each new turn re-reads it cheaply.
            cache_control: { type: "ephemeral" },
            // If the model declines for policy reasons, the API retries on its
            // default fallback model inside the same call.
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
          },
          { signal: request.signal },
        );

        for await (const event of stream) {
          if (event.type === "content_block_start") {
            if (event.content_block.type === "thinking") {
              send({ type: "thinking" });
            }
          } else if (
            event.type === "content_block_delta" &&
            event.delta.type === "text_delta"
          ) {
            send({ type: "text", text: event.delta.text });
          }
        }

        const final = await stream.finalMessage();
        send({
          type: "done",
          stopReason: final.stop_reason,
          model: final.model,
          inputTokens: final.usage.input_tokens,
          outputTokens: final.usage.output_tokens,
          cacheReadTokens: final.usage.cache_read_input_tokens ?? 0,
        });
      } catch (error) {
        // The user pressed Stop or closed the tab: nothing to report.
        if (
          !(error instanceof Anthropic.APIUserAbortError) &&
          !request.signal.aborted
        ) {
          console.error("chat route failed", error);
          send({ type: "error", message: describeError(error) });
        }
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed by the client disconnecting.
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
