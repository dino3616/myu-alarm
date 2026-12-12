#!/usr/bin/env python3
"""Post a signed remote-stop command to the myu-alarm server (Cloudflare Workers).

Usage: python3 tools/send-stop.py <session-id>
Reads STOP_SECRET.txt and server/.env (ADMIN_TOKEN). Secret values are
never printed. The app long-polls the server and verifies the code.
"""
import hashlib
import hmac
import json
import pathlib
import sys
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
    if len(sys.argv) != 2:
        print(__doc__, file=sys.stderr)
        return 2
    session = sys.argv[1].strip().upper()
    secret = (ROOT / "STOP_SECRET.txt").read_text().strip()
    mac = hmac.new(secret.encode(), session.encode(), hashlib.sha256).digest()
    code = f"{int.from_bytes(mac[:4], 'big') % 1_000_000:06d}"
    e = env()
    req = urllib.request.Request(
        f"{e.get('PUBLIC_URL', 'http://127.0.0.1:8787')}/sessions/{session}/stop",
        data=json.dumps({"code": code}).encode(),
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
