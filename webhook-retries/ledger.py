"""Apply synthetic payment notifications to a local SQLite ledger."""
import argparse
import json
import sqlite3
from contextlib import closing
from pathlib import Path


def validate(event: dict) -> None:
    if not isinstance(event, dict) or set(event) != {"event_id", "payment_id", "cents"}:
        raise ValueError("Expected exactly event_id, payment_id and cents")
    for field in ("event_id", "payment_id"):
        key = event[field]
        if not isinstance(key, str) or not key or key.strip() != key:
            raise ValueError(f"Invalid {field}")
    amount = event["cents"]
    # A JSON boolean is also an instance of int in Python.
    if type(amount) is not int or not 0 < amount < 2**63:
        raise ValueError("Expected positive integer cents within SQLite range")


def record(db: sqlite3.Connection, event: dict) -> str:
    """Classify one delivery inside the caller's write transaction."""
    validate(event)
    eid, pid, amount = event["event_id"], event["payment_id"], event["cents"]
    original = db.execute(
        "SELECT payment_id, cents FROM events WHERE event_id = ?", (eid,)
    ).fetchone()
    if original:
        if original != (pid, amount):
            return "Review conflict"
        decision = "Skip retry"
    else:
        # Remember new event IDs even when the payment was already posted.
        db.execute("INSERT INTO events VALUES (?, ?, ?)", (eid, pid, amount))
        created = db.execute(
            "INSERT INTO ledger VALUES (?, ?) ON CONFLICT(payment_id) DO NOTHING",
            (pid, amount),
        ).rowcount
        if created:
            return "Post payment"
        decision = "Skip duplicate"

    posted = db.execute(
        "SELECT cents FROM ledger WHERE payment_id = ?", (pid,)
    ).fetchone()
    return decision if posted == (amount,) else "Review conflict"


def process(events: list[dict], database: str = ":memory:") -> dict:
    """Commit a whole file or roll it back on malformed input."""
    if not isinstance(events, list):
        raise ValueError("Expected a JSON array")
    with closing(sqlite3.connect(database, timeout=10)) as db, db:
        # Serialize writers before any read that determines a posting decision.
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            "CREATE TABLE IF NOT EXISTS events (event_id TEXT PRIMARY KEY NOT NULL, "
            "payment_id TEXT NOT NULL, cents INTEGER NOT NULL CHECK(cents > 0))"
        )
        db.execute(
            "CREATE TABLE IF NOT EXISTS ledger (payment_id TEXT PRIMARY KEY NOT NULL, "
            "cents INTEGER NOT NULL CHECK(cents > 0))"
        )
        # Sum in Python so a ledger of individually valid amounts can exceed SQLite's int64 sum.
        opening = sum(row[0] for row in db.execute("SELECT cents FROM ledger"))
        running = opening
        audit = []
        for event in events:
            decision = record(db, event)
            change = event["cents"] if decision == "Post payment" else 0
            running += change
            audit.append(dict(event, decision=decision, change_cents=change, balance_cents=running))
        ledger = dict(db.execute("SELECT payment_id, cents FROM ledger ORDER BY payment_id"))
        if running != sum(ledger.values()):
            raise RuntimeError("Batch movements do not reconcile to the ledger. Transaction rolled back.")
    return {
        "opening_cents": opening,
        "posted_cents": running - opening,
        "posted_count": sum(row["decision"] == "Post payment" for row in audit),
        "deliveries": audit,
        "skipped": sum(row["decision"].startswith("Skip") for row in audit),
        "review": sum(row["decision"] == "Review conflict" for row in audit),
        "ledger_cents": ledger,
        "ledger_total_cents": running,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("events", type=Path, help="JSON array of payment events")
    parser.add_argument("--db", default=":memory:", help="Optional SQLite file for repeat runs")
    args = parser.parse_args()
    try:
        results = process(json.loads(args.events.read_text(encoding="utf-8")), args.db)
    except (OSError, ValueError, sqlite3.Error) as error:
        parser.error(str(error))
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
