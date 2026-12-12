#!/usr/bin/env python3
"""Post a signed alarm delete/disable command to the myu-alarm server.

Usage: python3 tools/send-delete.py <hour> <minute> [--disable]
Removes (or disables) waiting alarms at that time. The resident
service applies it after verifying the HMAC signature.
Secret values are never printed.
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
    ap.add_argument("--disable", action="store_true", help="disable instead of delete")
    a = ap.parse_args()

    cmd_type = "disable" if a.disable else "delete"
    secret = (ROOT / "STOP_SECRET.txt").read_text().strip()
    nonce = secrets.token_hex(8)
    ts = int(time.time() * 1000)
    payload = f"{cmd_type}:{a.hour}:{a.minute}:{nonce}:{ts}"
    sig = hmac.new(secret.encode(), payload.encode(), hashlib.sha256).hexdigest()
    body = {
        "type": cmd_type, "hour": a.hour, "minute": a.minute,
        "nonce": nonce, "ts": ts, "sig": sig,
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
