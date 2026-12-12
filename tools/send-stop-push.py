#!/usr/bin/env python3
"""Send a remote-stop push to myu-alarm via the Expo Push API.

Usage:
  python3 tools/send-stop-push.py <session-id> [--token ExponentPushToken[...]]

The push token is read from --token, else from push-token.txt next to the
project root (gitignored). The stop code is derived from STOP_SECRET.txt
(HMAC-SHA256, same algorithm as the app) and never printed.
"""
import argparse
import hashlib
import hmac
import json
import pathlib
import sys
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent


def stop_code(secret: str, session: str) -> str:
    mac = hmac.new(secret.encode(), session.encode(), hashlib.sha256).digest()
    return f"{int.from_bytes(mac[:4], 'big') % 1_000_000:06d}"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("session")
    ap.add_argument("--token", default=None)
    args = ap.parse_args()

    secret = (ROOT / "STOP_SECRET.txt").read_text().strip()
    token = args.token
    if not token:
        token_file = ROOT / "push-token.txt"
        if not token_file.exists():
            print("push token not found: pass --token or save it to push-token.txt", file=sys.stderr)
            return 1
        token = token_file.read_text().strip()

    payload = {
        "to": token,
        "title": "みゅアラーム",
        "body": "起床証明合格。止めるね。",
        "data": {"type": "stop", "session": args.session, "code": stop_code(secret, args.session)},
        "priority": "high",
    }
    req = urllib.request.Request(
        "https://exp.host/--/api/v2/push/send",
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=30) as res:
        body = json.loads(res.read())
    print(json.dumps(body, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
