import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { checkClaudeCli } from "@/lib/claude-cli";
import { ADMIN_COOKIE, isValidAdminToken } from "@/lib/session";


async function requireAdmin(): Promise<boolean> {
  const cookieStore = await cookies();
  return isValidAdminToken(cookieStore.get(ADMIN_COOKIE)?.value);
}

export async function GET() {
  if (!(await requireAdmin())) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  const status = await checkClaudeCli();
  return NextResponse.json({
    ok: status.ok,
    version: status.version,
    message: status.message,
    workdir: process.env.CLAUDE_WORKDIR || "data/workspace",
    binary: process.env.CLAUDE_BIN || "claude",
    model: process.env.CLAUDE_MODEL || null,
  });
}
