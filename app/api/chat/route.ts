import Anthropic from "@anthropic-ai/sdk";
import { cookies } from "next/headers";
import type { ChatStreamEvent, ChatTurn } from "@/lib/chat-types";
import { KEY_COOKIE, resolveApiKey } from "@/lib/api-key";
import { SESSION_COOKIE, isValidSessionToken } from "@/lib/session";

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

function parseTurns(body: unknown): ChatTurn[] | null {
  const raw = (body as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const turns: ChatTurn[] = [];
  for (const item of raw) {
    const { role, content } = (item ?? {}) as Record<string, unknown>;
    if (role !== "user" && role !== "assistant") return null;
    if (typeof content !== "string" || content.trim() === "") return null;
    turns.push({ role, content });
  }
  if (turns[0].role !== "user" || turns[turns.length - 1].role !== "user") {
    return null;
  }
  return turns;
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
      { error: "No API key set. Open Settings to add your Console API key." },
      { status: 500 },
    );
  }
  const client = new Anthropic({ apiKey: key });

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
            messages: turns,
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
