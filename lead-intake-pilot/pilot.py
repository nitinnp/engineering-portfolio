"""Offline lead intake, assisted review and an explicit Salesforce delivery step."""

from dataclasses import dataclass
from pathlib import Path
import re
import sqlite3
import sys

# The sibling demo owns the Salesforce contract and its offline transport.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "salesforce-integration"))
from adapter import AmbiguousLead, IntegrationError, Transport, upsert_lead
from demo import SandboxDouble


@dataclass(frozen=True)
class Reply:
    status: int
    body: dict[str, str]


def suggest(inquiry: str) -> str:
    """Deterministic stand-in for an AI suggestion. It has no write capability."""
    if re.search(r"\b(demo|pricing|quote)\b", inquiry, re.IGNORECASE):
        return "Consider approval. The inquiry includes a buying signal."
    return "Check intent before approving. No clear buying signal was found."


def normalize(payload: object) -> dict[str, str] | None:
    limits = {"source_id": 64, "company": 100, "last_name": 80, "inquiry": 500}
    if not isinstance(payload, dict) or set(payload) != set(limits):
        return None
    result = {}
    for field, limit in limits.items():
        value = payload[field]
        if not isinstance(value, str) or not value.isprintable() or not value.strip():
            return None
        value = value.strip()
        if len(value) > limit:
            return None
        result[field] = value
    if not re.fullmatch(r"[A-Za-z0-9_-]+", result["source_id"]):
        return None
    # The fictional upstream form defines its IDs as case-insensitive.
    result["source_id"] = result["source_id"].upper()
    return result


class Pilot:
    """Single-worker example. Only handle() is exposed to public callers."""

    def __init__(self, db: sqlite3.Connection, send: Transport):
        self.db = db
        self.send = send
        db.row_factory = sqlite3.Row
        db.execute("""
            CREATE TABLE IF NOT EXISTS intake (
                source_id TEXT PRIMARY KEY, company TEXT NOT NULL, last_name TEXT NOT NULL,
                inquiry TEXT NOT NULL, suggestion TEXT NOT NULL, reviewer TEXT,
                state TEXT NOT NULL DEFAULT 'pending'
                    CHECK(state IN ('pending','approved','rejected','held','synced')),
                attempts INTEGER NOT NULL DEFAULT 0,
                CHECK ((state = 'pending') = (reviewer IS NULL))
            )
        """)

        db.execute("""
            CREATE TABLE IF NOT EXISTS lead_events (
                sequence INTEGER PRIMARY KEY, source_id TEXT NOT NULL, event TEXT NOT NULL,
                actor TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        """)
        db.execute("CREATE INDEX IF NOT EXISTS events_by_id ON lead_events(source_id, sequence)")

    def _record(self, key: str, event: str, actor: str | None = None) -> None:
        self.db.execute("INSERT INTO lead_events(source_id, event, actor) VALUES (?,?,?)",
                        (key, event, actor))

    def _needs_resolution(self, key: str) -> bool:
        last = self.db.execute("""
            SELECT event FROM lead_events WHERE source_id=? AND event IN ('ambiguous','resolved')
            ORDER BY sequence DESC LIMIT 1
        """, (key,)).fetchone()
        return last is not None and last["event"] == "ambiguous"

    def trace(self, key: str) -> dict:
        """Internal history. Never include form fields or CRM responses."""
        row = self._find(key)
        if not row:
            raise ValueError("Unknown intake")
        events = self.db.execute("""
            SELECT sequence, event, actor, created_at FROM lead_events WHERE source_id=? ORDER BY sequence
        """, (key,))
        return {"source_id": key, "state": row["state"], "attempts": row["attempts"],
                "requires_resolution": self._needs_resolution(key),
                "events": [dict(event) for event in events]}

    def resolve_match(self, key: str, reviewer: str) -> None:
        """Record internal confirmation of a CRM-side correction. No write is sent."""
        if reviewer not in ("reviewer-1", "reviewer-2"):
            raise PermissionError("Unknown demo reviewer")
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            if not self._needs_resolution(key):
                raise ValueError("No ambiguous match awaiting resolution")
            self._record(key, "resolved", reviewer)

    def _find(self, key: str) -> sqlite3.Row | None:
        return self.db.execute("SELECT * FROM intake WHERE source_id=?", (key,)).fetchone()

    def handle(self, method: str, path: str, payload: object) -> Reply:
        """Accept a decoded JSON object. Public input can never set review state."""
        if path != "/v1/leads":
            return Reply(404, {"error": "not_found"})
        if method != "POST":
            return Reply(405, {"error": "method_not_allowed"})
        fields = normalize(payload)
        if fields is None:
            return Reply(400, {"error": "invalid_lead"})
        key = fields["source_id"]
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            existing = self._find(key)
            if existing:
                if any(existing[name] != value for name, value in fields.items()):
                    self._record(key, "conflict")
                    return Reply(409, {"error": "source_id_conflict"})
                self._record(key, "duplicate")
                return Reply(200, {"id": key, "receipt": "duplicate"})
            self.db.execute("""
                INSERT INTO intake(source_id, company, last_name, inquiry, suggestion)
                VALUES (:source_id, :company, :last_name, :inquiry, :suggestion)
            """, {**fields, "suggestion": suggest(fields["inquiry"])})
            self._record(key, "queued")
        return Reply(201, {"id": key, "receipt": "queued"})

    def pending(self) -> list[dict]:
        return [dict(row) for row in self.db.execute(
            "SELECT * FROM intake WHERE state='pending' ORDER BY rowid"
        )]

    def review(self, key: str, reviewer: str, decision: str) -> str:
        """Internal operator action. Approval and delivery remain separate commits."""
        if reviewer not in ("reviewer-1", "reviewer-2"):
            raise PermissionError("Unknown demo reviewer")
        if decision not in ("approved", "rejected"):
            raise ValueError("Choose approved or rejected")
        with self.db:
            changed = self.db.execute("""
                UPDATE intake SET state=?, reviewer=? WHERE source_id=? AND state='pending'
            """, (decision, reviewer, key))
            if changed.rowcount != 1:
                raise ValueError("A pending intake is required")
            self._record(key, decision, reviewer)
        return decision

    def deliver(self, key: str) -> str:
        """Explicit operator retry after a hold uses the original external ID."""
        record = self._find(key)
        if not record:
            raise ValueError("Unknown intake")
        if record["state"] == "synced":
            return "already_synced"
        if record["state"] not in ("approved", "held"):
            return "blocked"

        if self._needs_resolution(key):
            return "resolution_required"

        # Commit the hold before sending. A crash or lost response leaves a
        # recoverable record and cannot be mistaken for confirmed delivery.
        with self.db:
            self.db.execute("""
                UPDATE intake SET state='held', attempts=attempts+1 WHERE source_id=?
            """, (key,))
            self._record(key, "patch_started")
        try:
            outcome = upsert_lead(self.send, key, record["company"], record["last_name"])
        except AmbiguousLead:
            with self.db:
                self._record(key, "ambiguous")
            return "held"
        except (IntegrationError, OSError) as exc:
            with self.db:
                self._record(key, "reply_missing" if isinstance(exc, OSError) else "upsert_failed")
            return "held"
        with self.db:
            self.db.execute("UPDATE intake SET state='synced' WHERE source_id=?", (key,))
            self._record(key, outcome)
        return outcome


if __name__ == "__main__":
    crm = SandboxDouble()

    def lose_first_reply(request):
        response = crm(request)
        if len(crm.calls) == 1:
            raise TimeoutError("Simulated lost acknowledgement")
        return response

    form = {"source_id": "WEB-42", "company": "Sample Works", "last_name": "Example",
            "inquiry": "Could we schedule a demo?"}
    db = sqlite3.connect(":memory:")
    try:
        pilot = Pilot(db, lose_first_reply)
        for _ in range(2):
            print(pilot.handle("POST", "/v1/leads", form))
        print("Review hint —", pilot.pending()[0]["suggestion"])
        print("Before approval —", pilot.deliver("WEB-42"))
        # A scripted operator action makes this walkthrough reproducible.
        print("Operator decision —", pilot.review("WEB-42", "reviewer-1", "approved"))
        print("Lost acknowledgement —", pilot.deliver("WEB-42"))
        print("Manual retry —", pilot.deliver("WEB-42"))
        print("Final replay —", pilot.deliver("WEB-42"))
        trace = pilot.trace("WEB-42")
        print(trace["source_id"], "→".join(event["event"] for event in trace["events"]))
        print("Salesforce PATCH attempts", len(crm.calls), "· Lead records", len(crm.leads))
    finally:
        db.close()
