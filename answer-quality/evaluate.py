"""Evaluate structured support replies against a local answer key."""

import argparse
from copy import deepcopy
import json
from pathlib import Path

FIELDS = ("answer", "source", "escalated")
DEFAULT_INPUT = Path(__file__).with_name("fixture.json")


def require_fields(record, expected, label):
    if not isinstance(record, dict) or set(record) != set(expected):
        raise ValueError(f"{label} must contain exactly {', '.join(expected)}")


def nonempty(value):
    return isinstance(value, str) and bool(value.strip())


def validate(data):
    require_fields(data, ("checks", "facts", "responses"), "Input")
    checks = data["checks"]
    if (not isinstance(checks, list) or not checks
            or any(key not in FIELDS for key in checks)
            or len(set(checks)) != len(checks)):
        raise ValueError("Select unique checks from answer, source, escalated")

    if not isinstance(data["facts"], dict):
        raise ValueError("facts must be a topic-to-fact object")
    for topic, fact in data["facts"].items():
        require_fields(fact, ("answer", "source"), f"Fact {topic!r}")
        if not all(nonempty(item) for item in (topic, fact["answer"], fact["source"])):
            raise ValueError("Every approved fact needs a topic, answer and source")

    if not isinstance(data["responses"], list) or not data["responses"]:
        raise ValueError("Supply at least one response")
    for i, row in enumerate(data["responses"], 1):
        require_fields(row, ("topic", *FIELDS), f"Response {i}")
        if not nonempty(row["topic"]):
            raise ValueError(f"Response {i} needs a topic")
        if not all(isinstance(row[field], str) for field in ("answer", "source")):
            raise ValueError(f"Response {i} needs text for answer and source")
        if not isinstance(row["escalated"], bool):
            raise ValueError(f"Response {i} needs a boolean escalation flag")


def evaluate(data):
    """Score selected fields independently. Keep every response in input order."""
    validate(data)
    checks, facts = data["checks"], data["facts"]
    totals = dict.fromkeys(checks, 0)
    rows = []
    for response in data["responses"]:
        topic = response["topic"]
        expected = dict(facts.get(topic, {"answer": "Unknown", "source": ""}))
        expected["escalated"] = topic not in facts
        differences = {}
        for field in checks:
            if response[field] == expected[field]:
                totals[field] += 1
            else:
                differences[field] = {
                    "expected": expected[field], "actual": response[field]
                }
        rows.append({
            "topic": topic,
            "passed": len(checks) - len(differences),
            "differences": differences,
        })
    return {
        "summary": {
            "checks_passed": sum(totals.values()),
            "checks_run": len(rows) * len(checks),
            "passed_by_field": totals,
            "responses_passing_all_checks": sum(not row["differences"] for row in rows),
            "responses_reviewed": len(rows),
        },
        "results": rows,
    }


def recheck(data, corrections):
    """Apply a batch of reviewed edits to a copy, then re-score every field."""
    validate(data)
    if set(data["checks"]) != set(FIELDS):
        raise ValueError("Rechecking corrections requires all three checks")
    if not isinstance(corrections, list) or not corrections:
        raise ValueError("Provide a list of approved corrections")
    before = evaluate(data)
    updated = deepcopy(data)
    seen = set()
    for edit in corrections:
        require_fields(edit, ("response", "topic", "field", "before", "after", "source"),
                       "Correction")
        number, field = edit["response"], edit["field"]
        if type(number) is not int or not 1 <= number <= len(data["responses"]):
            raise ValueError("Invalid response number")
        row = updated["responses"][number - 1]
        fact = data["facts"].get(row["topic"])
        if (row["topic"] != edit["topic"] or not fact or fact["source"] != edit["source"]):
            raise ValueError("Topic or approved reference changed")
        if field not in ("answer", "source") or (number, field) in seen:
            raise ValueError("Only one edit per answer or source is permitted")
        if row[field] != edit["before"] or row[field] == edit["after"]:
            raise ValueError("Correction is stale or already applied")
        if fact[field] != edit["after"]:
            raise ValueError("Correction differs from the approved fact")
        seen.add((number, field))
        row[field] = edit["after"]
    report = evaluate(updated)
    return {**report, "original_summary": before["summary"], "applied": deepcopy(corrections),
            "remaining_review": [i for i, row in enumerate(report["results"], 1)
                                 if row["differences"]]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fixture", type=Path, nargs="?", default=DEFAULT_INPUT)
    parser.add_argument("--strict", action="store_true",
                        help="Return exit code 1 when any selected check fails")
    parser.add_argument("--apply-approved", type=Path, metavar="JSON",
                        help="Apply reviewed edits in memory and recheck all responses")
    args = parser.parse_args()
    try:
        data = json.loads(args.fixture.read_text(encoding="utf-8"))
        if args.apply_approved:
            report = recheck(data, json.loads(args.apply_approved.read_text(encoding="utf-8")))
        else:
            report = evaluate(data)
    except (ValueError, OSError) as error:
        parser.error(str(error))
    print(json.dumps(report, indent=2))
    summary = report["summary"]
    return int(args.strict and summary["checks_passed"] != summary["checks_run"])


if __name__ == "__main__":
    raise SystemExit(main())
