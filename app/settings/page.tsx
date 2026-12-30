"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

type Status = { source: "cookie" | "env" | "none"; last4: string | null };

function describe(status: Status): string {
  if (status.source === "cookie") {
    return `Using a key you saved here, ending …${status.last4}.`;
  }
  if (status.source === "env") {
    return `Using the ANTHROPIC_API_KEY from the server environment, ending …${status.last4}.`;
  }
  return "No key is set. Paste one below to start chatting.";
}

export default function SettingsPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function refresh() {
    const res = await fetch("/api/settings/key");
    if (res.status === 401) {
      window.location.assign("/login");
      return;
    }
    if (res.ok) setStatus((await res.json()) as Status);
  }

  useEffect(() => {
    // Status is fetched after mount; the setState happens after an await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, []);

  async function save() {
    if (key.trim() === "" || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/settings/key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: key.trim() }),
      });
      const data = (await res.json().catch(() => null)) as
        | (Status & { ok?: boolean; error?: string })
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
      const res = await fetch("/api/settings/key", { method: "DELETE" });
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

  return (
    <main className="mx-auto w-full max-w-xl flex-1 p-6">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-lg font-semibold">Settings</h1>
        <Link href="/" className="text-sm text-accent hover:underline">
          ← Back to chat
        </Link>
      </div>

      <section className="rounded-2xl border border-line bg-surface p-5">
        <h2 className="font-medium">Anthropic API key</h2>
        <p className="mt-1 text-sm text-muted">
          {status ? describe(status) : "Checking…"}
        </p>

        <label className="mt-5 block text-sm font-medium" htmlFor="key">
          Paste a new key to rotate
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
          Get this from the Claude Console (platform.claude.com) → API Keys. It is
          stored encrypted in a cookie on this device, never shown again.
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
