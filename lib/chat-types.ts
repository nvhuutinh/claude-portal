// Shapes shared by the chat route and the browser.

export type ChatTurn = { role: "user" | "assistant"; content: string };

/** One line of the newline-delimited JSON stream sent by POST /api/chat. */
export type ChatStreamEvent =
  | { type: "text"; text: string }
  | { type: "thinking" }
  | {
      type: "done";
      stopReason: string | null;
      model: string;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
    }
  | { type: "error"; message: string };
