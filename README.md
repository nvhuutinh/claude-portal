# Claude Portal

A private, password-gated chat portal that streams replies from **Claude Code CLI**
using your **Claude subscription** (claude.ai / Pro / Max). No Anthropic Console
API key (`sk-ant-…`) is required.

- **Chat** (`/`) — password login (`PORTAL_PASSWORD`), streamed Markdown replies,
  file upload (images, PDF, Office, text/code). History is saved in the browser
  (localStorage). Multi-turn context uses Claude Code `--resume`.
- **Admin** (`/admin`) — separate code login (`ADMIN_CODE`) showing whether the
  Claude Code CLI is installed and reachable on the server.

## Requirements

1. **Node.js 20+**
2. **Claude Code CLI** on the same machine (and same OS user) as the portal:

```bash
npm install -g @anthropic-ai/claude-code
claude   # complete browser / device-code login with your subscription
claude -p "hi"   # sanity check
```

## Environment variables

Copy `.env.example` to `.env.local`:

| Name | Required | What |
| --- | --- | --- |
| `SESSION_SECRET` | yes | 32+ random chars; signs cookies |
| `PORTAL_PASSWORD` | yes | Chat login password |
| `ADMIN_CODE` | yes | Admin page code (different from the password) |
| `CLAUDE_BIN` | no | Path to `claude` (default: `claude` on PATH) |
| `CLAUDE_WORKDIR` | no | Working directory for CLI sessions (default: `data/workspace`) |
| `CLAUDE_MODEL` | no | Optional model override |
| `CLAUDE_MAX_TURNS` | no | Agent turn cap per message (default: `8`) |
| `CLAUDE_PERMISSION_MODE` | no | e.g. `acceptEdits`, `plan`, `dontAsk` (default: `acceptEdits`) |

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
```

## Run on a VM

```bash
npm install
npm run build
PORT=3000 npm start
```

Run the Node process as the **same user** that ran `claude` login, so credentials
in `~/.claude` are visible. Put the app behind HTTPS in production (cookies use
`secure` when `NODE_ENV=production`).

Example systemd unit:

```ini
# /etc/systemd/system/claude-portal.service
[Service]
WorkingDirectory=/opt/claude-portal
ExecStart=/usr/bin/npm start
Environment=PORT=3000
EnvironmentFile=/opt/claude-portal/.env.local
# Important: user must match the account that logged into Claude Code
User=ubuntu
Restart=always

[Install]
WantedBy=multi-user.target
```

## How it works

Each chat message spawns:

```text
claude -p --output-format stream-json --verbose --include-partial-messages \
  [--resume <session_id>] "…"
```

The portal maps Claude Code stream-json events to the same NDJSON protocol the
UI already expects (`text`, `thinking`, `done`, `error`). The CLI `session_id`
is stored per conversation in the browser and sent back on the next turn.

## Notes

- **Attachments** are written under `CLAUDE_WORKDIR/uploads/` for that turn so
  Claude can read them; they are deleted afterwards.
- The CLI can use tools (Read, etc.) according to `CLAUDE_PERMISSION_MODE`.
  Tighten this on a shared host.
- This is **not** the Anthropic Messages API. Usage counts against your Claude
  subscription / Claude Code limits, not Console API credits.

## License

Private / as published by the repo owner.

## Deploy on Render

Render runs a **long-lived Docker container**, so Claude Code CLI works (unlike Vercel).

### 1. Create a subscription token (on your laptop)

```bash
npm i -g @anthropic-ai/claude-code
claude setup-token
```

Approve in the browser, then **copy** the printed token (`claude_oauth_…` / long-lived OAuth token).

### 2. Push this repo to GitHub and create a Web Service

**Option A — Blueprint**

1. In Render: **New → Blueprint**
2. Select the repo (contains `render.yaml`)
3. Fill secrets when prompted

**Option B — Manual Web Service**

1. **New → Web Service** → connect the repo
2. Runtime: **Docker**
3. Dockerfile path: `./Dockerfile`
4. Plan: **Free** works (sleeps when idle, no disk); **Starter** or higher for an always-on portal

### 3. Environment variables (Render → Environment)

| Variable | Required | Notes |
| --- | --- | --- |
| `PORTAL_PASSWORD` | yes | Chat login |
| `ADMIN_CODE` | yes | `/admin` login |
| `SESSION_SECRET` | yes | 32+ chars (or use Generate) |
| `CLAUDE_CODE_OAUTH_TOKEN` | yes | From `claude setup-token` |
| `CLAUDE_WORKDIR` | no | Default `/data/workspace` |
| `CLAUDE_BIN` | no | Default `claude` |

Do **not** set `ANTHROPIC_API_KEY` if you want usage on your Claude subscription. That key overrides OAuth in `-p` mode.

### 4. Persistent disk (optional, paid plans only)

In the service **Disks** tab (or via `render.yaml`):

- Mount path: `/data`
- Size: 1 GB is enough to start

This keeps `CLAUDE_WORKDIR` across deploys. Note: a disk limits the service to **one instance**.

### 5. Deploy and test

1. Wait for the build (installs Claude Code in the image, builds Next.js)
2. Open `https://<your-service>.onrender.com`
3. Log in with `PORTAL_PASSWORD`
4. `/admin` → should show CLI ready

If chat fails with auth errors, re-run `claude setup-token` on your laptop and update `CLAUDE_CODE_OAUTH_TOKEN` in Render.

### Notes

- Token is long-lived (~1 year) but not infinite; rotate when Claude asks you to re-auth.
- Treat `CLAUDE_CODE_OAUTH_TOKEN` like a password; never commit it.
- Free Render instances spin down after ~15 min idle (first request then takes about a minute) and have no disk, so server-side Claude sessions are lost on restart. `render.yaml` defaults to the free plan.
