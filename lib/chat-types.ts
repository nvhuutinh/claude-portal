// Shapes shared by the chat route and the browser.

export const MAX_BINARY_BYTES = 10 * 1024 * 1024;
export const MAX_TEXT_CHARS = 1_000_000;
export const MAX_ATTACHMENTS = 10;

export const IMAGE_MEDIA_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
] as const;

export type OfficeFileType = "docx" | "xlsx" | "pptx";

export type Attachment =
  | { kind: "image"; name: string; mediaType: string; data: string }
  | { kind: "pdf"; name: string; data: string }
  | { kind: "office"; name: string; fileType: OfficeFileType; data: string }
  | { kind: "text"; name: string; text: string };

export const OFFICE_EXTENSIONS: Record<string, OfficeFileType> = {
  docx: "docx",
  xlsx: "xlsx",
  pptx: "pptx",
};

export type ChatTurn = {
  role: "user" | "assistant";
  content: string;
  attachments?: Attachment[];
};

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
      cliSessionId?: string | null;
      costUsd?: number | null;
      durationMs?: number | null;
    }
  | { type: "error"; message: string };
