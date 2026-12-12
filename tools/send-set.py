#!/usr/bin/env python3
"""Post a signed alarm-ADD command to the myu-alarm server (Cloudflare Workers).

Adds an alarm; existing alarms are kept (same time already waiting
updates that alarm). Commands queue server-side, so back-to-back
sets (2:00 then 2:30) are both delivered.

Usage: python3 tools/send-set.py <hour> <minute> [--fade 30] [--guard 1]
       [--window 60] [--inactive 15]
The resident service in the app polls once a minute and applies it after
verifying the HMAC signature. Secret values are never printed.
"""
import argparse
import hashlib
import hmac
import json
import pathlib
import secrets
import time
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent


def env() -> dict:
    out = {}
    for line in (ROOT / "server" / ".env").read_text().splitlines():
        if "=" in line:
            k, v = line.split("=", 1)
            out[k.strip()] = v.strip()
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("hour", type=int)
    ap.add_argument("minute", type=int)
    ap.add_argument("--fade", type=int, default=30)
    ap.add_argument("--guard", type=int, default=1)
    ap.add_argument("--window", type=int, default=60)
    ap.add_argument("--inactive", type=int, default=15)
    a = ap.parse_args()

    secret = (ROOT / "STOP_SECRET.txt").read_text().strip()
    nonce = secrets.token_hex(8)
    ts = int(time.time() * 1000)
    payload = f"set:{a.hour}:{a.minute}:{a.fade}:{a.guard}:{a.window}:{a.inactive}:{nonce}:{ts}"
    sig = hmac.new(secret.encode(), payload.encode(), hashlib.sha256).hexdigest()
    body = {
        "hour": a.hour, "minute": a.minute, "fade": a.fade, "guard": a.guard,
        "window": a.window, "inactive": a.inactive, "nonce": nonce, "ts": ts, "sig": sig,
    }
    e = env()
    req = urllib.request.Request(
        f"{e.get('PUBLIC_URL', 'http://127.0.0.1:8787')}/commands/set",
        data=json.dumps(body).encode(),
        headers={
            "Content-Type": "application/json",
            "User-Agent": "myu-alarm-tools/1.0",
            "Authorization": f"Bearer {e['ADMIN_TOKEN']}",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as res:
        print(res.read().decode())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
