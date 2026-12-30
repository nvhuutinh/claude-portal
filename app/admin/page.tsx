"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

type CliStatus = {
  ok: boolean;
  version: string | null;
  message: string;
  workdir: string;
  binary: string;
  model: string | null;
};

export default function AdminPage() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [status, setStatus] = useState<CliStatus | null>(null);
  const [busy, setBusy] = useState(false);

  async function loadStatus(): Promise<boolean> {
    const res = await fetch("/api/admin/status");
    if (res.status === 401) {
      setAuthed(false);
      return false;
    }
    if (res.ok) {
      setStatus((await res.json()) as CliStatus);
      setAuthed(true);
      return true;
    }
    return false;
  }

  useEffect(() => {
    void loadStatus();
  }, []);

  async function signIn(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setCodeError("");
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      if (res.ok) {
        setCode("");
        await loadStatus();
      } else {
        setCodeError(res.status === 401 ? "Wrong admin code." : "Sign-in failed.");
      }
    } catch {
      setCodeError("Could not reach the server.");
    }
    setBusy(false);
  }

  async function signOut() {
    await fetch("/api/admin/logout", { method: "POST" }).catch(() => {});
    setAuthed(false);
    setStatus(null);
  }

  async function refresh() {
    setBusy(true);
    await loadStatus();
    setBusy(false);
  }

  if (authed === null) {
    return (
      <main className="mx-auto max-w-lg p-6 text-sm text-zinc-500">
        Checking admin session…
      </main>
    );
  }

  if (!authed) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-6 p-6">
        <div>
          <h1 className="text-xl font-semibold text-zinc-900">Admin</h1>
          <p className="mt-1 text-sm text-zinc-500">
            Enter the admin code to see Claude Code CLI status on this server.
          </p>
        </div>
        <form onSubmit={signIn} className="flex flex-col gap-3">
          <input
            type="password"
            autoComplete="current-password"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Admin code"
            className="rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-500"
          />
          {codeError ? <p className="text-sm text-red-600">{codeError}</p> : null}
          <button
            type="submit"
            disabled={busy || code.trim() === ""}
            className="rounded-lg bg-zinc-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            Sign in
          </button>
        </form>
        <Link href="/" className="text-sm text-zinc-500 underline">
          Back to chat
        </Link>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col gap-6 p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-zinc-900">Claude Code status</h1>
          <p className="mt-1 text-sm text-zinc-500">
            This portal uses your Claude subscription via the Claude Code CLI —
            not an Anthropic Console API key.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void signOut()}
          className="text-sm text-zinc-500 underline"
        >
          Sign out
        </button>
      </div>

      {status ? (
        <div
          className={`rounded-xl border p-4 text-sm ${
            status.ok
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-red-200 bg-red-50 text-red-900"
          }`}
        >
          <p className="font-medium">{status.ok ? "CLI ready" : "CLI not ready"}</p>
          <p className="mt-1">{status.message}</p>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs opacity-90">
            <dt>Binary</dt>
            <dd className="font-mono">{status.binary}</dd>
            <dt>Version</dt>
            <dd className="font-mono">{status.version ?? "—"}</dd>
            <dt>Workdir</dt>
            <dd className="font-mono break-all">{status.workdir}</dd>
            <dt>Model</dt>
            <dd className="font-mono">{status.model ?? "(CLI default)"}</dd>
          </dl>
        </div>
      ) : null}

      <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-sm text-zinc-700">
        <p className="font-medium text-zinc-900">Setup on the server</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>
            On your laptop:{" "}
            <code className="rounded bg-white px-1">npm i -g @anthropic-ai/claude-code</code>{" "}
            then <code className="rounded bg-white px-1">claude setup-token</code>.
          </li>
          <li>
            Copy the printed token into the server env var{" "}
            <code className="rounded bg-white px-1">CLAUDE_CODE_OAUTH_TOKEN</code>{" "}
            (Render → Environment).
          </li>
          <li>
            Do not set <code className="rounded bg-white px-1">ANTHROPIC_API_KEY</code> if you
            want subscription usage.
          </li>
          <li>
            Redeploy, then refresh this page. Confirm with chat or{" "}
            <code className="rounded bg-white px-1">claude -p &quot;hi&quot;</code> in the
            container.
          </li>
        </ol>
      </div>

      <div className="flex gap-3">
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={busy}
          className="rounded-lg bg-zinc-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          Refresh status
        </button>
        <Link
          href="/"
          className="rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-700"
        >
          Open chat
        </Link>
      </div>
    </main>
  );
}
