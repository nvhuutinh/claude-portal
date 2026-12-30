import Anthropic from "@anthropic-ai/sdk";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  KEY_COOKIE,
  KEY_MAX_AGE_SECONDS,
  decryptKey,
  encryptKey,
  last4,
  resolveApiKey,
} from "@/lib/api-key";
import { SESSION_COOKIE, isValidSessionToken } from "@/lib/session";

async function requireSession(): Promise<boolean> {
  const cookieStore = await cookies();
  return isValidSessionToken(cookieStore.get(SESSION_COOKIE)?.value);
}

// Status: which key the server would use, and its last 4 characters.
export async function GET() {
  if (!(await requireSession())) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  const cookieStore = await cookies();
  const { key, source } = await resolveApiKey(cookieStore.get(KEY_COOKIE)?.value);
  return NextResponse.json({
    source,
    last4: key ? last4(key) : null,
  });
}

// Save (rotate) the key after checking it works.
export async function POST(request: Request) {
  if (!(await requireSession())) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as { key?: unknown } | null;
  const key = typeof body?.key === "string" ? body.key.trim() : "";

  if (!key.startsWith("sk-ant-")) {
    return NextResponse.json(
      { error: "That doesn't look like a Console API key (it should start with sk-ant-)." },
      { status: 400 },
    );
  }

  // Cheap, unbilled check that the key is accepted.
  try {
    await new Anthropic({ apiKey: key }).models.list({ limit: 1 });
  } catch (error) {
    if (
      error instanceof Anthropic.AuthenticationError ||
      error instanceof Anthropic.PermissionDeniedError
    ) {
      return NextResponse.json(
        { error: "The Claude API rejected that key." },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: "Couldn't reach the Claude API to verify the key. Try again." },
      { status: 502 },
    );
  }

  const response = NextResponse.json({ ok: true, source: "cookie", last4: last4(key) });
  response.cookies.set(KEY_COOKIE, await encryptKey(key), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: KEY_MAX_AGE_SECONDS,
  });
  return response;
}

// Remove the stored key; the server falls back to the env var.
export async function DELETE() {
  if (!(await requireSession())) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  const cookieStore = await cookies();
  // Nothing to do if there was no cookie key, but clearing is harmless.
  await decryptKey(cookieStore.get(KEY_COOKIE)?.value);
  const { source, key } = await resolveApiKey(undefined);
  const response = NextResponse.json({
    ok: true,
    source,
    last4: key ? last4(key) : null,
  });
  response.cookies.delete(KEY_COOKIE);
  return response;
}
