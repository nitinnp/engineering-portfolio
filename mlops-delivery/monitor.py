"""Check a later ticket batch for input drift and changes to queue workload."""

import argparse
import json
import math
from pathlib import Path

from model import FEATURES, ROOT, load_tickets, normalize, predict, read_json, summarize, summarize_scores


GATES = {"sample_size", "both_classes_supported", "recall_floor", "accuracy_gain", "brier_reduction"}


def validate(artifact):
    """Catch incompatible artifacts and inconsistent model choices before scoring."""
    if (artifact["schema_version"] != 1 or artifact["recipe"] != "ticket-logit-v1"
            or artifact["features"] != list(FEATURES)):
        raise ValueError("Incompatible model schema")
    gates = artifact["checks"]
    if set(gates) != GATES or any(type(flag) is not bool for flag in gates.values()):
        raise ValueError("Missing or invalid gate results")
    expected = "candidate" if all(gates.values()) else "baseline"
    if artifact["selected"] != expected:
        raise ValueError("Model selection disagrees with release checks")
    candidate = artifact["models"]["candidate"]
    baseline = artifact["models"]["baseline"]
    if candidate["kind"] != "logistic" or baseline["kind"] != "wait_rule":
        raise ValueError("Model type disagrees with recipe")
    ref = candidate["reference"]
    for vector in (ref["means"], ref["scales"], candidate["weights"]):
        if len(vector) != len(FEATURES) or not all(map(math.isfinite, vector)):
            raise ValueError("Invalid parameter vector")
    if min(ref["scales"]) <= 0 or not math.isfinite(candidate["intercept"]):
        raise ValueError("Invalid model scale or intercept")
    cfg = artifact["policy"]["monitoring"]
    if type(cfg["min_batch"]) is not int or cfg["min_batch"] < 1:
        raise ValueError("Invalid minimum batch size")
    for key in ("max_feature_shift_sd", "max_score_shift", "max_flag_rate_shift"):
        if not math.isfinite(cfg[key]) or cfg[key] < 0:
            raise ValueError(f"Invalid monitoring limit for {key}")
    for key in ("mean_score", "flag_rate"):
        if not 0 <= artifact["training_scores"][key] <= 1:
            raise ValueError("Invalid reference score")
    if not 0 < artifact["policy"]["training"]["classification_threshold"] < 1:
        raise ValueError("Invalid threshold")


def validate_capacity(capacity):
    if type(capacity) is not int or capacity < 0:
        raise ValueError("Capacity must be a nonnegative integer")


def staffing_plan(rows, scores, threshold, capacity, *, include_queue=False):
    """Keep overflow visible. Rank flagged tickets only when IDs are requested."""
    validate_capacity(capacity)
    pairs = zip(rows, scores, strict=True)
    if include_queue:
        flagged = sorted((-score, row["sequence"], row["id"])
                         for row, score in pairs if score >= threshold)
        count = len(flagged)
    else:
        count = sum(score >= threshold for _, score in pairs)
    plan = {
        "capacity": capacity,
        "flagged": count,
        "scheduled": min(count, capacity),
        "overflow": max(0, count - capacity),
        "spare_slots": max(0, capacity - count),
    }
    if include_queue:
        plan["review_ids"] = [ticket for _, _, ticket in flagged[:capacity]]
        plan["overflow_ids"] = [ticket for _, _, ticket in flagged[capacity:]]
    return plan


def monitor(artifact, rows, *, capacity=120, include_queue=False):
    validate(artifact)
    validate_capacity(capacity)
    if not rows or rows[0]["sequence"] <= artifact["last_sequence"]:
        raise ValueError("Expected a nonempty batch after the entire holdout window")
    cfg = artifact["policy"]["monitoring"]
    active = artifact["selected"]
    report = {
        "input_sha256": artifact["input_sha256"],
        "selected": active,
        "sequence_range": [rows[0]["sequence"], rows[-1]["sequence"]],
        "size": len(rows),
        "limits": cfg,
    }
    if len(rows) < cfg["min_batch"]:
        return {**report, "status": "insufficient_data", "alerts": [],
                "next_step": "Collect a larger window before evaluating drift."}

    # Both models share the same historical feature population.
    reference = artifact["models"]["candidate"]["reference"]
    drift = normalize(summarize(rows)["means"], reference)
    threshold = artifact["policy"]["training"]["classification_threshold"]
    scores = [predict(artifact["models"][active], row["x"]) for row in rows]
    profile = summarize_scores(scores, threshold)
    plan = staffing_plan(rows, scores, threshold, capacity, include_queue=include_queue)
    before = artifact["training_scores"]
    alerts = []
    measurements = {}

    def compare(name, delta, limit):
        measurements[name] = round(delta, 6)
        if abs(measurements[name]) > limit:
            alerts.append(name)

    for name, shift in zip(FEATURES, drift, strict=True):
        compare(f"{name}_sd", shift, cfg["max_feature_shift_sd"])
    compare("mean_score", profile["mean_score"] - before["mean_score"], cfg["max_score_shift"])
    compare("flag_rate", profile["flag_rate"] - before["flag_rate"], cfg["max_flag_rate_shift"])
    action = []
    if plan["overflow"]:
        unit = "review" if plan["overflow"] == 1 else "reviews"
        action.append(f'Assign {plan["overflow"]} excess {unit} to another shift or manual triage.')
    if alerts:
        action.append("Pause new promotions. Check the feed and verify outcomes before rollback.")
    if not action:
        action.append("Continue collecting outcomes for the next labeled evaluation.")
    return {
        **report,
        "staffing": plan,
        "training": before,
        "batch": profile,
        "changes": measurements,
        "alerts": alerts,
        "status": "review" if alerts or plan["overflow"] else "stable",
        "next_step": " ".join(action),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("batch", type=Path, help="Unlabeled CSV in chronological order")
    parser.add_argument("--artifact", type=Path, default=ROOT / "artifact.json")
    parser.add_argument("--strict", action="store_true", help="Exit 1 for review or insufficient data")
    parser.add_argument("--capacity", type=int, default=120,
                        help="Available review slots in this batch (default 120)")
    parser.add_argument("--include-queue", action="store_true",
                        help="Include simulated ticket IDs in priority order")
    args = parser.parse_args()
    try:
        result = monitor(read_json(args.artifact), load_tickets(args.batch, labeled=False),
                         capacity=args.capacity, include_queue=args.include_queue)
    except (OSError, ValueError, KeyError, TypeError) as err:
        parser.error(str(err))
    print(json.dumps(result, indent=2, allow_nan=False))
    raise SystemExit(int(args.strict and result["status"] != "stable"))
