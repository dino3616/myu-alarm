#!/usr/bin/env bash
# Start the myu-alarm remote-command server (localhost) and, when a
# Cloudflare Tunnel token is configured, expose it over HTTPS.
#
# Why a tunnel: the phone must reach this server from the internet, and
# the VM has no public ingress. Cloudflare Tunnel is the chosen,
# explainable option. It needs a Cloudflare account + a domain on
# Cloudflare (named tunnel) — that part is the user's to approve/create.
# Without it the server still runs locally and deep-link/manual stop
# keep working; only autonomous remote set/stop waits for the tunnel.
#
# Setup (once, by user):
#   1. Cloudflare dashboard -> Zero Trust -> Networks -> Tunnels ->
#      Create tunnel (Cloudflared), name it myu-alarm
#   2. Public hostname: e.g. alarm.example.com -> http://localhost:8787
#   3. Copy the tunnel token into .env (apps/server/.env) as CLOUDFLARE_TUNNEL_TOKEN
#      and the hostname as PUBLIC_URL=https://alarm.example.com
#   4. Run this script; give the app PUBLIC_URL + DEVICE_TOKEN via
#      myualarm://set?hour=8&minute=0&server=<PUBLIC_URL>&token=<DEVICE_TOKEN>
set -euo pipefail
cd "$(dirname "$0")"
set -a
# shellcheck disable=SC1091
source .env
set +a
PORT="${PORT:-8787}"

if curl -s --max-time 2 "http://127.0.0.1:${PORT}/healthz" >/dev/null 2>&1; then
  echo "server already running"
else
  nohup bun run src/local-server.ts >>server.log 2>&1 &
  echo $! > server.pid
  sleep 1
fi
curl -s --max-time 3 "http://127.0.0.1:${PORT}/healthz"
echo

if [ -n "${CLOUDFLARE_TUNNEL_TOKEN:-}" ]; then
  if [ -f tunnel.pid ] && kill -0 "$(cat tunnel.pid)" 2>/dev/null; then
    echo "cloudflared already running"
  else
    # Token via env, not argv (argv is visible in `ps` to other users).
    TUNNEL_TOKEN="$CLOUDFLARE_TUNNEL_TOKEN" nohup "$HOME/workspace/bin/cloudflared" tunnel run \
      >>tunnel.log 2>&1 &
    echo $! > tunnel.pid
    echo "cloudflared started; public URL: ${PUBLIC_URL:-<set PUBLIC_URL in .env>}"
  fi
else
  echo "CLOUDFLARE_TUNNEL_TOKEN not set: server is local-only for now."
  echo "See the setup steps at the top of this script."
fi
