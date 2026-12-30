// Shapes shared by the chat route and the browser.

// Limits (authoritative copy is enforced server-side in the chat route).
export const MAX_BINARY_BYTES = 10 * 1024 * 1024; // per image/pdf, before base64
export const MAX_TEXT_CHARS = 1_000_000; // per text file
export const MAX_ATTACHMENTS = 10;

export const IMAGE_MEDIA_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
] as const;

export type OfficeFileType = "docx" | "xlsx" | "pptx";

export type Attachment =
  | { kind: "image"; name: string; mediaType: string; data: string } // base64, no data: prefix
  | { kind: "pdf"; name: string; data: string } // base64, no data: prefix
  | { kind: "office"; name: string; fileType: OfficeFileType; data: string } // base64
  | { kind: "text"; name: string; text: string };

// Extension -> how we handle the file in the browser.
export const OFFICE_EXTENSIONS: Record<string, OfficeFileType> = {
  docx: "docx",
  xlsx: "xlsx",
  pptx: "pptx",
};

export type ChatTurn = {
  role: "user" | "assistant";
  content: string;
  attachments?: Attachment[]; // user turns only
};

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
