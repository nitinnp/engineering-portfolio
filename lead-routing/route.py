"""Preview ordered CRM assignment rules without writing to a CRM."""

import argparse
import json
import re
from collections import Counter
from pathlib import Path

DEFAULT_INPUT = Path(__file__).with_name("fixture.json")
REVIEW = "Manual review"


def text(value):
    """Allow absent lead attributes, but reject malformed types."""
    if value is None:
        return ""
    if not isinstance(value, str):
        raise ValueError("Expected text or null")
    return value.strip()


def state_code(value):
    return isinstance(value, str) and bool(re.fullmatch("[A-Z]{2}", value))


def validate_rows(rows, label, allowed):
    if not isinstance(rows, list):
        raise ValueError(f"{label} must be a list")
    seen = set()
    for index, row in enumerate(rows, 1):
        if not isinstance(row, dict) or set(row) - allowed:
            raise ValueError(f"Invalid fields in {label} row {index}")
        key = text(row.get("id"))
        if not key or key != row["id"] or key in seen:
            raise ValueError(f"Invalid or duplicate id in {label} row {index}")
        seen.add(key)


def validate_rules(rules):
    validate_rows(rules, "rules", {"id", "segment", "states", "team"})
    for rule in rules:
        for key in ("segment", "team"):
            value = text(rule.get(key))
            if not value or value != rule[key]:
                raise ValueError(f"Invalid {key} for rule {rule['id']}")
        if rule["team"].casefold() == REVIEW.casefold():
            raise ValueError("Manual review is a reserved team")
        states = rule.get("states")
        if states == "*":
            continue
        if (not isinstance(states, list) or not states
                or not all(state_code(s) for s in states)
                or len(set(states)) != len(states)):
            raise ValueError(f"Invalid state list for rule {rule['id']}")


def assign(lead, rules):
    state = text(lead.get("state")).upper()
    segment = text(lead.get("segment"))
    result = {
        "id": lead["id"], "state": state or "Missing", "segment": segment or "Missing",
        "team": REVIEW, "rule": None,
    }
    missing = [name for name, value in (("state", state), ("segment", segment)) if not value]
    if missing:
        result["reason"] = "Missing " + " and ".join(missing)
    elif not state_code(state):
        result["reason"] = "Invalid state format"
    else:
        matches = [
            rule for rule in rules
            if rule["segment"].casefold() == segment.casefold()
            and (rule["states"] == "*" or state in rule["states"])
        ]
        if matches:
            result.update(team=matches[0]["team"], rule=matches[0]["id"])
            if len(matches) > 1:
                result["lower_priority_matches"] = [rule["id"] for rule in matches[1:]]
        else:
            result["reason"] = "No matching rule"
    return result


def route(data):
    """Validate the batch first, then make one decision for each unique lead."""
    if not isinstance(data, dict) or set(data) != {"rules", "leads"}:
        raise ValueError("Input must contain only rules and leads")
    rules, leads = data["rules"], data["leads"]
    validate_rules(rules)
    validate_rows(leads, "leads", {"id", "state", "segment"})
    decisions = [assign(lead, rules) for lead in leads]
    counts = Counter(item["team"] for item in decisions)
    return {
        "summary": {
            "received": len(leads),
            "routed": len(leads) - counts[REVIEW],
            "manual_review": counts[REVIEW],
            "overlaps": sum("lower_priority_matches" in row for row in decisions),
            "by_team": dict(counts),
        },
        "decisions": decisions,
    }


def compare(data, proposed_rules):
    """Isolate rule changes by applying both configurations to the same leads."""
    baseline = route(data)
    proposal = route({"rules": proposed_rules, "leads": data["leads"]})
    changes = []
    for before, after in zip(baseline["decisions"], proposal["decisions"], strict=True):
        if before != after:
            changes.append({
                "id": after["id"],
                "previous_owner": before["team"],
                "proposed_owner": after["team"],
                "previous_rules": [before["rule"], *before.get("lower_priority_matches", [])]
                                  if before["rule"] else [],
                "proposed_rules": [after["rule"], *after.get("lower_priority_matches", [])]
                                  if after["rule"] else [],
                "reason": after.get("reason", "First matching rule wins"),
            })
    proposal["impact"] = {
        "owner_changes": sum(row["previous_owner"] != row["proposed_owner"] for row in changes),
        "new_manual_reviews": sum(row["previous_owner"] != REVIEW and row["proposed_owner"] == REVIEW
                                  for row in changes),
        "changed_decisions": changes,
    }
    return proposal


def preview_nj(data, priority):
    """Place a specialist before or after the existing national rules."""
    if priority not in ("first", "last"):
        raise ValueError("Choose first or last")
    if not isinstance(data, dict) or not isinstance(data.get("rules"), list):
        raise ValueError("Provide an ordered rule list")
    proposed = data["rules"].copy()
    specialist = {"id": "nj-specialist", "segment": "Business", "states": ["NJ"], "team": "NJ business"}
    proposed.insert(0 if priority == "first" else len(proposed), specialist)
    return compare(data, proposed)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fixture", type=Path, nargs="?", default=DEFAULT_INPUT)
    parser.add_argument("--strict", action="store_true",
                        help="Exit 1 for manual reviews or overlapping rules")
    parser.add_argument("--nj", choices=("first", "last"),
                        help="Compare current ownership with a New Jersey specialist rule")
    args = parser.parse_args()
    try:
        data = json.loads(args.fixture.read_text(encoding="utf-8"))
        report = preview_nj(data, args.nj) if args.nj else route(data)
    except (ValueError, OSError) as error:
        parser.error(str(error))
    print(json.dumps(report, indent=2))
    summary = report["summary"]
    return int(args.strict and summary["manual_review"] + summary["overlaps"] > 0)


if __name__ == "__main__":
    raise SystemExit(main())
