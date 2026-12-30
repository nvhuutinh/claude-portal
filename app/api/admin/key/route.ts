import { NextResponse } from "next/server";

/** API keys are no longer used — this portal talks to the Claude Code CLI. */
export async function GET() {
  return NextResponse.json(
    {
      error:
        "This portal no longer uses Anthropic API keys. Use Claude Code CLI login on the server instead. See GET /api/admin/status.",
    },
    { status: 410 },
  );
}

export async function POST() {
  return GET();
}

export async function DELETE() {
  return GET();
}
