# Claude Portal

A private, password-gated chat portal that streams replies from the Claude API.
The API key stays on the server and is never sent to the browser.

- **Chat** (`/`) — password login (`PORTAL_PASSWORD`), streamed Markdown replies,
  file upload (images, PDF, Word/Excel/PowerPoint, text/code). History is saved in
  the browser only (localStorage).
- **Admin** (`/admin`) — separate code login (`ADMIN_CODE`) where you paste/rotate
  the Anthropic API key. It is stored encrypted in a cookie, or you can set the
  `ANTHROPIC_API_KEY` env var as a fallback.

## Environment variables

Copy `.env.example` to `.env.local` and fill it in:

| Name | Required | What |
| --- | --- | --- |
| `SESSION_SECRET` | yes | 32+ random chars; signs cookies and encrypts the stored key. `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `PORTAL_PASSWORD` | yes | Password for the chat login. |
| `ADMIN_CODE` | yes | Code for the `/admin` page. Keep it different from the password. |
| `ANTHROPIC_API_KEY` | optional | Fallback key if none is set on `/admin`. A Console key (`sk-ant-…`) from platform.claude.com. |
| `CLAUDE_MODEL` | optional | Defaults to `claude-opus-5-6`. Set `claude-sonnet-5-6` for lower cost. |

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
```

## Run on a VM

No Vercel needed — it's a standard Node server.

```bash
npm install
npm run build
PORT=3000 npm start      # serves the built app
```

Keep it running with a process manager, e.g. a systemd unit:

```ini
# /etc/systemd/system/claude-portal.service
[Service]
WorkingDirectory=/opt/claude-portal
ExecStart=/usr/bin/npm start
Environment=PORT=3000
EnvironmentFile=/opt/claude-portal/.env.local
Restart=always
User=www-data

[Install]
WantedBy=multi-user.target
```

Then `systemctl enable --now claude-portal`. Put it behind nginx/Caddy for HTTPS
(the cookies are marked `secure` in production, so a real deployment needs TLS).

Unlike Vercel, a VM has no request-body or function-time limits, so large uploads
and long replies just work (the API's own cap is 32 MB per request).

## Notes

- **Office files** are converted to Markdown server-side (text, tables, headings).
  PDFs and images are sent to the model as-is.
- **Attachments are re-sent with each follow-up turn** in a chat, so a big file
  costs tokens on every reply. Start a new chat to drop them.
- Set a monthly spend limit in the Claude Console — the portal has no rate limit.
