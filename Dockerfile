# Claude Portal — runs Next.js + Claude Code CLI (subscription via CLAUDE_CODE_OAUTH_TOKEN)
FROM node:22-bookworm-slim

# System deps some CLI features expect
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    git \
    && rm -rf /var/lib/apt/lists/*

# Install Claude Code CLI globally
RUN npm install -g @anthropic-ai/claude-code

WORKDIR /app

# Install app dependencies first (better layer cache)
COPY package.json package-lock.json* ./
RUN npm ci || npm install

COPY . .

# Next.js production build
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# Workspace for CLI sessions / uploads (mount a Render disk here if you want persistence)
RUN mkdir -p /data/workspace && chown -R node:node /data /app

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV CLAUDE_BIN=claude
ENV CLAUDE_WORKDIR=/data/workspace
# HOME so Claude Code can write config under /home/node if needed
ENV HOME=/home/node

USER node

EXPOSE 3000

CMD ["npm", "start"]
