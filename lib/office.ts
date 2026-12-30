import { parseOffice } from "officeparser";
import type { OfficeFileType } from "./chat-types";

// Converts a Word/Excel/PowerPoint file to Markdown so the model can read it.
// The API doesn't accept these formats directly (only PDF and images), so we
// extract their text server-side. Tables and headings survive as Markdown.
export async function officeToMarkdown(
  base64: string,
  fileType: OfficeFileType,
): Promise<string> {
  const buffer = Buffer.from(base64, "base64");
  const ast = await parseOffice(buffer, { fileType });
  const result = await ast.to("md");
  return String(result.value ?? "").trim();
}
