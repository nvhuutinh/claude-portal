"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

type Status = { source: "cookie" | "env" | "none"; last4: string | null };

function describe(status: Status): string {
  if (status.source === "cookie") {
    return `Using a saved key ending …${status.last4}.`;
  }
  if (status.source === "env") {
    return `Using ANTHROPIC_API_KEY from the server environment, ending …${status.last4}.`;
  }
  return "No key is set. Paste one below so the portal can chat.";
}

export default function AdminPage() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [status, setStatus] = useState<Status | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function loadStatus(): Promise<boolean> {
    const res = await fetch("/api/admin/key");
    if (res.status === 401) {
      setAuthed(false);
      return false;
    }
    if (res.ok) {
      setStatus((await res.json()) as Status);
      setAuthed(true);
      return true;
    }
    return false;
  }

  useEffect(() => {
    // Checks whether an admin cookie is already present; setState runs after the fetch.
    // eslint-disable-next-line react-hooks/set-state-in-effect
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

  async function save() {
    if (key.trim() === "" || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/admin/key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: key.trim() }),
      });
      const data = (await res.json().catch(() => null)) as
        | (Status & { error?: string })
        | null;
      if (res.ok && data) {
        setKey("");
        setStatus({ source: data.source, last4: data.last4 });
        setMessage("Key saved and verified.");
      } else {
        setError(data?.error ?? "Could not save the key.");
      }
    } catch {
      setError("Could not reach the server.");
    }
    setBusy(false);
  }

  async function remove() {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/admin/key", { method: "DELETE" });
      const data = (await res.json().catch(() => null)) as Status | null;
      if (res.ok && data) {
        setStatus(data);
        setMessage("Saved key removed.");
      } else {
        setError("Could not remove the key.");
      }
    } catch {
      setError("Could not reach the server.");
    }
    setBusy(false);
  }

  if (authed === null) {
    return (
      <main className="flex flex-1 items-center justify-center p-6 text-muted">
        Loading…
      </main>
    );
  }

  if (!authed) {
    return (
      <main className="flex flex-1 items-center justify-center p-6">
        <form
          onSubmit={signIn}
          className="w-full max-w-sm rounded-2xl border border-line bg-surface p-6 shadow-sm"
        >
          <h1 className="text-lg font-semibold">Admin</h1>
          <p className="mt-1 text-sm text-muted">Enter the admin code.</p>
          <input
            type="password"
            autoFocus
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Admin code"
            className="mt-5 w-full rounded-lg border border-line bg-background px-3 py-2 outline-none focus:border-accent"
          />
          {codeError && <p className="mt-2 text-sm text-red-600">{codeError}</p>}
          <button
            type="submit"
            disabled={busy || code === ""}
            className="mt-4 w-full rounded-lg bg-accent px-3 py-2 font-medium text-white disabled:opacity-50"
          >
            {busy ? "Checking…" : "Enter"}
          </button>
          <Link
            href="/"
            className="mt-4 block text-center text-sm text-muted hover:text-foreground"
          >
            ← Back to chat
          </Link>
        </form>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-xl flex-1 p-6">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-lg font-semibold">Admin</h1>
        <div className="flex items-center gap-4 text-sm">
          <Link href="/" className="text-accent hover:underline">
            ← Chat
          </Link>
          <button onClick={signOut} className="text-muted hover:text-foreground">
            Sign out
          </button>
        </div>
      </div>

      <section className="rounded-2xl border border-line bg-surface p-5">
        <h2 className="font-medium">Anthropic API key</h2>
        <p className="mt-1 text-sm text-muted">
          {status ? describe(status) : "Checking…"}
        </p>

        <label className="mt-5 block text-sm font-medium" htmlFor="key">
          Paste a key to set or rotate it
        </label>
        <input
          id="key"
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="sk-ant-…"
          autoComplete="off"
          className="mt-2 w-full rounded-lg border border-line bg-background px-3 py-2 font-mono text-sm outline-none focus:border-accent"
        />
        <p className="mt-2 text-xs text-muted">
          From the Claude Console (platform.claude.com) → API Keys. Stored encrypted
          in a cookie on this device, never shown again.
        </p>

        {message && <p className="mt-3 text-sm text-green-600">{message}</p>}
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

        <div className="mt-4 flex gap-2">
          <button
            onClick={save}
            disabled={busy || key.trim() === ""}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? "Saving…" : "Save & verify"}
          </button>
          {status?.source === "cookie" && (
            <button
              onClick={remove}
              disabled={busy}
              className="rounded-lg border border-line px-4 py-2 text-sm font-medium disabled:opacity-50"
            >
              Remove saved key
            </button>
          )}
        </div>
      </section>
    </main>
  );
}
