"""Run the synthetic returns assistant from a terminal or loopback browser."""

import argparse
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import secrets
import sqlite3
import sys

from intents import Ollama, Replay
from workflow import Assistant, Conflict, KEY


ROOT = Path(__file__).resolve().parent
ASSETS = {
    "/": ("chat.html", "text/html"),
    "/chat.html": ("chat.html", "text/html"),
    "/chat.css": ("chat.css", "text/css"),
    "/chat.js": ("chat.js", "text/javascript"),
}
MAX_BODY = 4096


def json_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate field")
    return result


def handler_for(database, model):
    """Serve only the UI allowlist and chat. No file browser or cross-origin API."""
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            # Never log message bodies, identifiers or query strings.
            pass

        def setup(self):
            super().setup()
            self.connection.settimeout(10)

        def send(self, code, data, mime="application/json"):
            if not isinstance(data, bytes):
                data = json.dumps(data).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", mime + "; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            self.end_headers()
            self.wfile.write(data)

        def local(self):
            host = self.headers.get("Host")
            port = self.server.server_port
            if host not in (f"127.0.0.1:{port}", f"localhost:{port}"):
                return False
            return self.headers.get("Origin") in (None, "http://" + host)

        def do_GET(self):
            if not self.local():
                return self.send(403, {"error": "local_only"})
            route = self.path.split("?", 1)[0]
            if route == "/mode":
                return self.send(200, {"mode": model.mode})
            if route in ASSETS:
                filename, mime = ASSETS[route]
                try:
                    content = (ROOT / filename).read_bytes()
                except OSError:
                    return self.send(404, {"error": "asset_unavailable"})
                return self.send(200, content, mime)
            self.send(404, {"error": "not_found"})

        def do_POST(self):
            if not self.local():
                return self.send(403, {"error": "local_only"})
            if self.path != "/chat":
                return self.send(404, {"error": "not_found"})
            if self.headers.get_content_type() != "application/json":
                return self.send(415, {"error": "json_required"})
            if self.headers.get("Transfer-Encoding") or len(self.headers.get_all("Content-Length", [])) != 1:
                return self.send(400, {"error": "invalid_length"})
            try:
                size = int(self.headers["Content-Length"])
                if not 0 < size <= MAX_BODY:
                    return self.send(413, {"error": "invalid_size"})
                raw = self.rfile.read(size)
                if len(raw) != size:
                    return self.send(400, {"error": "incomplete_body"})
                payload = json.loads(raw.decode("utf-8"), object_pairs_hook=json_object)
                with closing(sqlite3.connect(database)) as db:
                    result = Assistant(db, model).chat(payload)
            except (ValueError, RecursionError):
                return self.send(400, {"error": "invalid_request"})
            except Conflict:
                return self.send(409, {"error": "turn_conflict"})
            except (sqlite3.Error, OSError):
                return self.send(503, {"error": "storage_unavailable"})
            self.send(200, result)

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["demo", "chat", "serve", "audit", "reviews", "claim"])
    parser.add_argument("--mode", choices=["replay", "ollama"], default="replay")
    parser.add_argument("--db", type=Path, default=Path("returns.sqlite3"))
    parser.add_argument("--session", help="Use a stable demo ID across terminal restarts")
    parser.add_argument("--review", type=int, help="Review number from the local queue")
    parser.add_argument("--agent", choices=("agent-1", "agent-2"))
    args = parser.parse_args()
    if args.action == "claim" and (not args.agent or not args.review or args.review < 1):
        parser.error("Claim requires --agent and a positive --review number")
    if args.session and not KEY.fullmatch(args.session):
        parser.error("Choose an alphanumeric session ID with optional hyphens or underscores")
    model = Ollama() if args.mode == "ollama" else Replay()
    if args.action == "serve":
        with ThreadingHTTPServer(("127.0.0.1", 8765), handler_for(args.db, model)) as server:
            print(f"Simulation at http://127.0.0.1:8765/ · {model.mode} mode", flush=True)
            server.serve_forever()
        return

    database = ":memory:" if args.action == "demo" else args.db
    with closing(sqlite3.connect(database)) as db:
        bot = Assistant(db, model)
        if args.action in ("reviews", "claim"):
            if args.action == "claim":
                try:
                    bot.claim_review(args.review, args.agent)
                except Conflict as exc:
                    parser.error(str(exc))
            print(json.dumps(bot.reviews(), indent=2))
            return
        if args.action == "audit":
            for row in db.execute("SELECT id, created_at, session_id, response FROM turns ORDER BY id"):
                if not args.session or args.session == row["session_id"]:
                    result = json.loads(row["response"])
                    print(row["id"], row["created_at"], row["session_id"], result["state"],
                          ", ".join(result["events"]), result["case_id"] or "—")
            return

        session = args.session or "demo-" + secrets.token_hex(5)

        def respond(message):
            result = bot.chat({"session_id": session, "message": message})
            print("Assistant>", result["reply"])
            print("Events   >", ", ".join(result["events"]))

        if args.action == "demo":
            for message in ["I need to return a purchase", "ORD-1042", "CONFIRM RETURN", "CONFIRM RETURN"]:
                print("Customer >", message)
                respond(message)
            print("Cases    >", db.execute("SELECT COUNT(*) FROM cases").fetchone()[0])
            return
        print(f"Synthetic chat · {model.mode} · {session} · type EXIT to stop")
        for line in sys.stdin:
            if line.strip().upper() == "EXIT":
                break
            try:
                respond(line.strip())
            except (ValueError, Conflict) as exc:
                print("Try again>", exc)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
