"""Salesforce REST contracts. Callers provide an authenticated transport or a fake."""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timezone
import re
import sqlite3
from urllib.parse import urlencode

ROOT = "/services/data/v62.0"
LOCATOR = re.compile(re.escape(ROOT) + r"/query/[A-Za-z0-9_-]{1,200}")


@dataclass(frozen=True)
class Request:
    method: str
    path: str
    body: dict[str, str] | None = None


@dataclass(frozen=True)
class Response:
    status: int
    body: dict | None = None


Transport = Callable[[Request], Response]


class IntegrationError(Exception):
    """Operation failed. The message excludes customer content."""


class AmbiguousLead(IntegrationError):
    """More than one Lead matches this external ID. Resolve before retry."""


def upsert_lead(send: Transport, external_id: str, company: str, last_name: str) -> str:
    """Keep the identifier in the URL. Never pass through caller-selected fields."""
    if not isinstance(external_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", external_id):
        raise ValueError("Invalid intake identifier")
    if (not all(isinstance(v, str) and v.isprintable() for v in (company, last_name))
            or not 1 <= len(company.strip()) <= 100 or not 1 <= len(last_name.strip()) <= 80):
        raise ValueError("Supply a company and a last name within the field limits")
    response = send(Request(
        "PATCH", f"{ROOT}/sobjects/Lead/Intake_ID__c/{external_id}",
        {"Company": company.strip(), "LastName": last_name.strip()},
    ))
    if response.status == 300:
        raise AmbiguousLead("Multiple Leads match the intake identifier")
    if response.status == 201 and isinstance(response.body, dict) and response.body.get("success") is True:
        return "created"
    if response.status == 204:
        return "updated"
    raise IntegrationError(f"Lead upsert failed (HTTP {response.status})")


def utc_stamp(at: datetime) -> str:
    if at.utcoffset() is None or at.microsecond:
        raise ValueError("Use timezone-aware whole seconds")
    return at.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _case_pages(send: Transport, start: str, end: str):
    query = ("SELECT Id, Status, SystemModstamp FROM Case "
             f"WHERE SystemModstamp >= {start} AND SystemModstamp < {end} "
             "ORDER BY SystemModstamp, Id")
    path = f"{ROOT}/query?" + urlencode({"q": query})
    visited: set[str] = set()
    expected = None
    received = 0
    while True:
        if path in visited or len(visited) >= 100:
            raise IntegrationError("Invalid or excessive pagination")
        visited.add(path)
        response = send(Request("GET", path))
        data = response.body
        if response.status != 200 or not isinstance(data, dict):
            raise IntegrationError(f"Case query failed (HTTP {response.status})")
        if type(data.get("done")) is not bool or not isinstance(data.get("records"), list):
            raise IntegrationError("Invalid query page")
        # A locator can disappear early even with a successful HTTP status.
        # If the provider declared a count, require a complete, stable window.
        if "totalSize" in data:
            size = data["totalSize"]
            if type(size) is not int or size < 0 or (expected is not None and size != expected):
                raise IntegrationError("Inconsistent query size")
            expected = size
        received += len(data["records"])
        if expected is not None and (received > expected or (data["done"] and received != expected)):
            raise IntegrationError("Incomplete or excessive Case window")
        if data["done"] and data.get("nextRecordsUrl") is not None:
            raise IntegrationError("Unexpected locator on final page")
        yield data["records"]
        if data["done"]:
            return
        path = data.get("nextRecordsUrl")
        if not isinstance(path, str) or not LOCATOR.fullmatch(path):
            raise IntegrationError("Unexpected query locator")


def sync_cases(send: Transport, db: sqlite3.Connection, initial: datetime, until: datetime) -> int:
    """Single-writer example. Commit a bounded case window and cursor together."""
    if db.in_transaction:
        raise ValueError("Provide an idle connection")
    db.execute("CREATE TABLE IF NOT EXISTS cases(id TEXT PRIMARY KEY, status TEXT, stamp TEXT)")
    db.execute("CREATE TABLE IF NOT EXISTS cursor(id INTEGER PRIMARY KEY, stamp TEXT)")
    last = db.execute("SELECT stamp FROM cursor WHERE id=1").fetchone()
    start = utc_stamp(datetime.fromisoformat(last[0].replace("Z", "+00:00")) if last else initial)
    end = utc_stamp(until)
    if end <= start:
        raise ValueError("End must follow cursor")
    seen: set[str] = set()
    start_time = datetime.fromisoformat(start.replace("Z", "+00:00"))
    with db:
        db.execute("BEGIN IMMEDIATE")
        for rows in _case_pages(send, start, end):
            for record in rows:
                if not isinstance(record, dict) or not all(
                    isinstance(record.get(key), str) and record[key].strip()
                    for key in ("Id", "Status", "SystemModstamp")
                ):
                    raise IntegrationError("Invalid case row")
                if record["Id"] != record["Id"].strip() or record["Id"] in seen:
                    raise IntegrationError("Invalid or repeated Case identifier")
                seen.add(record["Id"])
                try:
                    stamp = datetime.fromisoformat(record["SystemModstamp"].replace("Z", "+00:00"))
                except ValueError:
                    raise IntegrationError("Invalid Case timestamp") from None
                if stamp.utcoffset() is None or not start_time <= stamp < until:
                    raise IntegrationError("Record outside query window")
                db.execute(
                    "INSERT INTO cases VALUES (?,?,?) ON CONFLICT(id) DO UPDATE "
                    "SET status=excluded.status, stamp=excluded.stamp "
                    "WHERE excluded.stamp >= cases.stamp",
                    (record["Id"], record["Status"], stamp.astimezone(timezone.utc).isoformat()),
                )
        db.execute("INSERT OR REPLACE INTO cursor VALUES (1,?)", (end,))
    return len(seen)
