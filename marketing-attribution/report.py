"""Attribute sample orders to UTM campaigns using an in-memory SQLite database."""

import argparse
import json
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit

BASE = Path(__file__).resolve().parent
DIMENSIONS = ("source", "medium", "campaign")


def read(name):
    return (BASE / name).read_text(encoding="utf-8")


def required(value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Expected a nonempty string")
    return value.strip()


def cents(value):
    if type(value) is not int or not 0 <= value < 2**63:
        raise ValueError("Amounts must be nonnegative integer cents")
    return value


def timestamp(value):
    """Accept UTC timestamps at second precision only."""
    dt = datetime.strptime(required(value), "%Y-%m-%dT%H:%M:%SZ")
    return int(dt.replace(tzinfo=timezone.utc).timestamp())


def tags(url):
    query = urlsplit(required(url)).query
    values = {}
    for name, value in parse_qsl(query, keep_blank_values=True, max_num_fields=100):
        name = name.strip().lower()
        if not name.startswith("utm_") or name[4:] not in DIMENSIONS:
            continue
        if name in values:
            raise ValueError(f"Repeated attribution parameter {name}")
        values[name] = value.strip().casefold()
    key = tuple(values.get("utm_" + dim, "") for dim in DIMENSIONS)
    if all(key):
        return ("tagged", *key)
    return ("incomplete" if values else "untagged", *key)


def identity(row):
    return required(row["id"]), required(row["visitor"]), timestamp(row["at"])


def load(db, data):
    if not isinstance(data, dict) or set(data) != {"orders", "visits", "spend", "lookback_days"}:
        raise ValueError("Expected orders, visits, spend and lookback_days")
    for name in ("orders", "visits", "spend"):
        if not isinstance(data[name], list) or any(not isinstance(r, dict) for r in data[name]):
            raise ValueError(f"{name} must be a list of records")
    days = data["lookback_days"]
    if type(days) is not int or not 1 <= days <= 365:
        raise ValueError("lookback_days must be an integer between 1 and 365")
    try:
        for row in data["visits"]:
            db.execute("INSERT INTO visit VALUES (?,?,?,?,?,?,?)", (*identity(row), *tags(row["url"])))
        for row in data["orders"]:
            money = cents(row["gross_cents"]), cents(row["refund_cents"])
            db.execute("INSERT INTO orders VALUES (?,?,?,?,?)", (*identity(row), *money))
        for row in data["spend"]:
            key = tuple(required(row[dim]).casefold() for dim in DIMENSIONS)
            db.execute("INSERT INTO spend VALUES (?,?,?,?)", (*key, cents(row["cents"])))
    except KeyError as exc:
        raise ValueError(f"Missing field {exc}") from exc
    except sqlite3.IntegrityError as exc:
        raise ValueError(f"Duplicate key or invalid amount. {exc}") from exc


def report(data, model="last"):
    if model not in ("first", "last"):
        raise ValueError("Model must be first or last")
    with closing(sqlite3.connect(":memory:")) as db:
        db.row_factory = sqlite3.Row
        db.executescript(read("schema.sql"))
        load(db, data)
        params = {"model": model, "seconds": data["lookback_days"] * 86400}
        db.execute("CREATE TEMP TABLE attributed AS " + read("attribute.sql"), params)
        audit = [dict(row) for row in db.execute("SELECT * FROM attributed ORDER BY order_id")]
        campaigns = [dict(row) for row in db.execute(read("campaigns.sql"))]
        total = sum(o["gross_cents"] - o["refund_cents"] for o in data["orders"])
        tagged = sum(row["net_cents"] for row in campaigns)
        unresolved = sum(row["net_cents"] for row in audit if row["kind"] != "tagged")
        if len(audit) != len(data["orders"]) or total != tagged + unresolved:
            raise RuntimeError("Attribution did not reconcile with the source orders")
        return {
            "model": model,
            "lookback_days": data["lookback_days"],
            "summary": {
                "orders": len(audit),
                "net_cents": total,
                "campaign_net_cents": tagged,
                "unassigned_net_cents": unresolved,
                "reported_spend_cents": sum(row["cents"] for row in data["spend"]),
            },
            "campaigns": campaigns,
            "audit": audit,
        }


def compare_models(data):
    """Trace revenue reassignments by order, including changes that offset in campaign totals."""
    first, last = (report(data, model) for model in ("first", "last"))
    if first["summary"] != last["summary"]:
        raise RuntimeError("Sales or spend changed across the two attribution rules")

    def campaign_key(row):
        return {key: row[key] for key in DIMENSIONS} if row["kind"] == "tagged" else None

    changes = []
    for before, after in zip(first["audit"], last["audit"], strict=True):
        if (before["order_id"], before["net_cents"]) != (after["order_id"], after["net_cents"]):
            raise RuntimeError("Orders differ across models")
        source, destination = campaign_key(before), campaign_key(after)
        if source != destination and before["net_cents"] > 0:
            changes.append({
                "order_id": before["order_id"], "net_cents": before["net_cents"],
                "first_visit": before["visit_id"], "last_visit": after["visit_id"],
                "from": source, "to": destination,
            })
    total = first["summary"]["net_cents"]
    moved = sum(row["net_cents"] for row in changes)
    share = (Decimal(moved) * 100 / total).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP) if total else None
    return {
        "model": "compare", "lookback_days": first["lookback_days"], "summary": first["summary"],
        "reassigned_cents": moved, "reassigned_percent": str(share) if share is not None else None,
        "changes": changes,
        "first_campaigns": first["campaigns"], "last_campaigns": last["campaigns"],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fixture", type=Path, nargs="?", default=BASE / "fixture.json")
    parser.add_argument("--model", choices=("first", "last", "compare"), default="last")
    args = parser.parse_args()
    try:
        data = json.loads(args.fixture.read_text(encoding="utf-8"))
        result = compare_models(data) if args.model == "compare" else report(data, args.model)
        print(json.dumps(result, indent=2))
    except (ValueError, OSError, sqlite3.Error) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
