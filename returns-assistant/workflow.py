"""A return can be opened only by confirming a previously issued, current offer."""

from dataclasses import dataclass
from datetime import date
import hashlib
import json
from pathlib import Path
import re
import sqlite3

from intents import Classifier, Replay, classify


ORDER = re.compile(r"(?<![a-z0-9_-])ORD-[0-9]{4}(?![a-z0-9_-])", re.I | re.ASCII)
KEY = re.compile(r"[a-zA-Z0-9_-]{1,64}")
CONFIRM = "CONFIRM RETURN"
ASK = "Please enter one order ID, such as ORD-1042."


class Conflict(Exception):
    """A retry changed the message, or a competing turn changed the session."""


@dataclass(frozen=True)
class Order:
    item: str
    delivered: date


@dataclass(frozen=True)
class Policy:
    version: str
    days: int
    today: date
    orders: dict[str, Order]

    @classmethod
    def load(cls, path: Path = Path(__file__).with_name("policy.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        if type(data["policy_days"]) is not int or not 1 <= data["policy_days"] <= 365:
            raise ValueError("Invalid return window")
        if not KEY.fullmatch(data["version"]):
            raise ValueError("Invalid policy version")
        orders = {}
        for key, row in data["orders"].items():
            if not ORDER.fullmatch(key) or key != key.upper() or not row["item"].strip():
                raise ValueError("Invalid order fixture")
            orders[key] = Order(row["item"], date.fromisoformat(row["delivery"]))
        return cls(data["version"], data["policy_days"], date.fromisoformat(data["as_of"]), orders)

    def age(self, key: str) -> int:
        return (self.today - self.orders[key].delivered).days

    def offer(self, key: str) -> str:
        """Bind consent to the exact displayed order and policy snapshot."""
        order = self.orders[key]
        return json.dumps([key, order.item, str(order.delivered), self.version, self.days, self.age(key)])


def validate(data: object) -> None:
    required = {"session_id", "message"}
    if not isinstance(data, dict) or not required <= data.keys() <= required | {"request_id"}:
        raise ValueError("Unexpected request fields")
    for field in ("session_id", "request_id"):
        if field in data and (not isinstance(data[field], str) or not KEY.fullmatch(data[field])):
            raise ValueError("Invalid request identifier")
    message = data["message"]
    if (not isinstance(message, str) or not message.strip() or len(message) > 500
            or any(0xD800 <= ord(char) <= 0xDFFF for char in message)):
        raise ValueError("Supply a message of 1 to 500 characters")


def route(message: str, model: Classifier) -> tuple[str, str | None]:
    # Only the literal user command can reach the confirmation branch.
    upper = message.upper()
    if message.isascii() and upper in (CONFIRM, "CANCEL", "AGENT"):
        return upper, None
    matches = {match.upper() for match in ORDER.findall(message)}
    if len(matches) > 1:
        return "ambiguous", None
    order = next(iter(matches), None)
    if order and order == upper:
        return "return", order
    return classify(model, message), order


class Assistant:
    """Use a dedicated idle SQLite connection. Session IDs provide no authentication."""

    def __init__(self, db: sqlite3.Connection, model: Classifier | None = None, policy: Policy | None = None):
        self.db = db
        self.db.row_factory = sqlite3.Row
        self.model = model or Replay()
        self.policy = policy or Policy.load()
        db.executescript("""
            CREATE TABLE IF NOT EXISTS cases(
                order_id TEXT PRIMARY KEY, case_id TEXT UNIQUE NOT NULL,
                snapshot TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS turns(
                id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, request_id TEXT,
                fingerprint TEXT, state TEXT NOT NULL, order_id TEXT, offer TEXT,
                response TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(session_id, request_id)
            );
            CREATE INDEX IF NOT EXISTS by_session ON turns(session_id, id);
            CREATE TABLE IF NOT EXISTS reviews(
                id INTEGER PRIMARY KEY, session_id TEXT NOT NULL UNIQUE,
                order_id TEXT, reason TEXT NOT NULL, day INTEGER, policy_days INTEGER NOT NULL,
                reviewer TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                claimed_at TEXT, CHECK ((reviewer IS NULL) = (claimed_at IS NULL))
            );
        """)

    def reviews(self) -> list[dict]:
        """Local operator view with no raw customer message or session identifier."""
        return [dict(row) for row in self.db.execute("""
            SELECT id, order_id, reason, day, policy_days, reviewer, created_at, claimed_at
            FROM reviews ORDER BY reviewer IS NOT NULL, id
        """)]

    def claim_review(self, review_id: int, reviewer: str) -> None:
        """Taking ownership assigns work only. It can never grant a return."""
        if reviewer not in ("agent-1", "agent-2"):
            raise ValueError("Unknown demo agent")
        with self.db:
            changed = self.db.execute("""
                UPDATE reviews SET reviewer=?, claimed_at=CURRENT_TIMESTAMP
                WHERE id=? AND reviewer IS NULL
            """, (reviewer, review_id))
            if changed.rowcount != 1:
                raise Conflict("This review is missing or already assigned")

    def _last(self, session: str):
        return self.db.execute(
            "SELECT id,state,order_id,offer,response FROM turns WHERE session_id=? ORDER BY id DESC LIMIT 1",
            (session,),
        ).fetchone()

    def _cached(self, session, request_id, fingerprint):
        if request_id is None:
            return None
        row = self.db.execute(
            "SELECT fingerprint,response FROM turns WHERE session_id=? AND request_id=?",
            (session, request_id),
        ).fetchone()
        if row and row["fingerprint"] != fingerprint:
            raise Conflict("This request ID belongs to a different message")
        return json.loads(row["response"]) if row else None

    def chat(self, data: dict) -> dict:
        validate(data)
        session, request_id = data["session_id"], data.get("request_id")
        message = data["message"].strip()
        fingerprint = hashlib.sha256(message.encode()).hexdigest() if request_id else None
        cached = self._cached(session, request_id, fingerprint)
        if cached:
            return cached
        previous = self._last(session)
        terminal = previous and previous["state"] in ("cancelled", "opened", "escalated")
        # Never hold the database write lock while waiting for a local model.
        intent, order = ("terminal", None) if terminal else route(message, self.model)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            cached = self._cached(session, request_id, fingerprint)
            if cached:
                return cached
            latest = self._last(session)
            if latest != previous:
                raise Conflict("Session advanced while processing this turn")
            answer = self._decide(previous, intent, order)
            key = answer["order_id"]
            if answer["state"] == "escalated" and not terminal:
                # Queue and turn commit together. A terminal replay reuses its reference.
                review = self.db.execute("""
                    INSERT INTO reviews(session_id, order_id, reason, day, policy_days)
                    VALUES(?,?,?,?,?)
                """, (session, key, answer["events"][-2], answer["days_since_delivery"], answer["policy_days"]))
                answer["review_id"] = review.lastrowid
            offer = self.policy.offer(key) if answer["state"] == "awaiting_confirmation" else None
            self.db.execute("""
                INSERT INTO turns(session_id,request_id,fingerprint,state,order_id,offer,response)
                VALUES(?,?,?,?,?,?,?)
            """, (session, request_id, fingerprint, answer["state"], key, offer, json.dumps(answer)))
        return answer

    def _decide(self, previous, intent, order):
        policy = self.policy

        def reply(state, text, events, key=None, case=None):
            return {
                "state": state, "reply": text, "order_id": key, "case_id": case,
                "item": policy.orders[key].item if key else None,
                "days_since_delivery": policy.age(key) if key else None,
                "policy_days": policy.days, "policy_version": policy.version,
                "mode": self.model.mode, "events": events,
            }

        def escalate(why, code, key=None):
            events = (["order_found"] if key else []) + [code, "escalated"]
            return reply("escalated", why + " A person would need to review this. No staff were contacted.",
                         events, key)

        if intent == "terminal":
            stored = json.loads(previous["response"])
            stored["events"] = ["receipt_replayed" if stored["case_id"] else "session_closed"]
            return stored
        if intent == "CANCEL":
            return reply("cancelled", "Cancelled. This chat opened no return.", ["cancelled"])
        if intent in ("AGENT", "human"):
            key = previous["order_id"] if previous else None
            return escalate("You requested help.", "agent_requested", key if key in policy.orders else None)
        if intent == "unavailable":
            return escalate("I could not verify the suggested intent.", "classification_failed")

        if intent == CONFIRM:
            if not previous or previous["state"] != "awaiting_confirmation":
                return reply("awaiting_order", "Check an order before confirming. " + ASK, ["confirmation_blocked"])
            key = previous["order_id"]
            if key not in policy.orders or not 0 <= policy.age(key) <= policy.days:
                return escalate("The order is no longer eligible.", "eligibility_changed")
            if previous["offer"] != policy.offer(key):
                return reply("awaiting_order", "The offer changed. " + ASK, ["offer_changed"])
            case_id = "RET-" + key.removeprefix("ORD-")
            inserted = self.db.execute("""
                INSERT INTO cases(order_id,case_id,snapshot) VALUES(?,?,?)
                ON CONFLICT(order_id) DO NOTHING
            """, (key, case_id, previous["offer"])).rowcount
            action = "case_opened" if inserted else "receipt_replayed"
            text = f"Return case {case_id} for {key} is open. No refund or shipment was initiated."
            return reply("opened", text, ["confirmation_received", action], key, case_id)

        if intent == "ambiguous":
            return reply("awaiting_order", "I found multiple orders. " + ASK, ["ambiguous_order"])
        if intent == "policy":
            return reply("awaiting_order", f"Returns are eligible through day {policy.days} after delivery. " + ASK,
                         ["policy_read"])
        if intent == "return" and order:
            if order not in policy.orders:
                return escalate("I could not find that sample order.", "order_missing")
            age = policy.age(order)
            if age < 0:
                return escalate("This order has not been delivered.", "not_delivered", order)
            if age > policy.days:
                return escalate(f"{order} arrived {age} days ago, outside the {policy.days}-day window.",
                                "outside_window", order)
            text = (f"{order} · {policy.orders[order].item} arrived {age} days ago. "
                    f"Eligible under the {policy.days}-day policy. Type CONFIRM RETURN to open a case or CANCEL.")
            return reply("awaiting_confirmation", text, ["order_found", "eligible", "confirmation_requested"], order)

        # Ambiguous free text clears any prior offer. A stale yes can never approve a different order.
        return reply("awaiting_order", "I can check a return or explain the policy. " + ASK, ["order_requested"])
