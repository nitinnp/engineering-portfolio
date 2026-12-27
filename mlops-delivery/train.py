"""Fit on earlier tickets, test on later tickets, and select a demo model."""

import argparse
import hashlib
import json
from statistics import fmean

from model import FEATURES, ROOT, load_tickets, normalize, predict, read_json, score_profile, sigmoid, summarize


def fit(rows, config):
    if {r["y"] for r in rows} != {0, 1}:
        raise ValueError("Training requires both classes")
    reference = summarize(rows)
    if min(reference["scales"]) == 0:
        raise ValueError("Training features must have nonzero variance")
    if (not 1 <= config["epochs"] <= 10000 or not 0 < config["learning_rate"] <= 1
            or not 0 <= config["l2"] <= 1):
        raise ValueError("Invalid optimization settings")
    examples = [(normalize(row["x"], reference), row["y"]) for row in rows]
    weights, bias = [0.0] * len(FEATURES), 0.0
    rate, n = config["learning_rate"], len(examples)
    for _ in range(config["epochs"]):
        gradients, residual = [0.0] * len(weights), 0.0
        for x, y in examples:
            error = sigmoid(bias + sum(a * b for a, b in zip(x, weights))) - y
            residual += error
            for i, value in enumerate(x):
                gradients[i] += value * error
        bias -= rate * residual / n
        for i, gradient in enumerate(gradients):
            weights[i] -= rate * (gradient / n + config["l2"] * weights[i])
    return {"kind": "logistic", "reference": reference, "intercept": bias, "weights": weights}


def evaluate(model, rows, threshold):
    pairs = [(predict(model, r["x"]), r["y"]) for r in rows]
    tp = sum(p >= threshold and y == 1 for p, y in pairs)
    tn = sum(p < threshold and y == 0 for p, y in pairs)
    positives = sum(y for _, y in pairs)
    if positives == 0 or positives == len(rows):
        raise ValueError("Holdout requires both classes")
    return {
        "accuracy": (tp + tn) / len(rows),
        "recall": tp / positives,
        "brier": fmean((p - y) ** 2 for p, y in pairs),
        "tp": tp, "tn": tn, "fp": len(rows) - positives - tn, "fn": positives - tp,
    }


def checks(candidate, baseline, holdout, policy):
    positives = sum(r["y"] for r in holdout)
    return {
        "sample_size": len(holdout) >= policy["min_holdout"],
        "both_classes_supported": min(positives, len(holdout) - positives) >= policy["min_per_class"],
        "recall_floor": candidate["recall"] >= policy["min_recall"],
        "accuracy_gain": candidate["accuracy"] - baseline["accuracy"] >= policy["min_accuracy_gain"],
        "brier_reduction": baseline["brier"] - candidate["brier"] >= policy["min_brier_reduction"],
    }


def train(rows, policy):
    cfg = policy["training"]
    threshold = cfg["classification_threshold"]
    if not 0 < threshold < 1:
        raise ValueError("Invalid classification threshold")
    cut = cfg["last_training_sequence"]
    earlier = [r for r in rows if r["sequence"] <= cut]
    later = [r for r in rows if r["sequence"] > cut]
    if not earlier or not later:
        raise ValueError("Training and holdout partitions must both exist")

    models = {"baseline": {"kind": "wait_rule", "cutoff": cfg["baseline_wait_minutes"]},
              "candidate": fit(earlier, cfg)}
    metrics = {name: evaluate(model, later, threshold) for name, model in models.items()}
    gates = checks(metrics["candidate"], metrics["baseline"], later, policy["promotion"])
    active = "candidate" if all(gates.values()) else "baseline"
    provenance = json.dumps({"rows": rows, "policy": policy}, sort_keys=True).encode()
    return {
        "schema_version": 1,
        "recipe": "ticket-logit-v1",
        "input_sha256": hashlib.sha256(provenance).hexdigest(),
        "features": list(FEATURES),
        "training_rows": len(earlier),
        "holdout_rows": len(later),
        "last_sequence": later[-1]["sequence"],
        "policy": policy,
        "models": models,
        "holdout_metrics": metrics,
        "checks": gates,
        "selected": active,
        "training_scores": score_profile(models[active], earlier, threshold),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--strict", action="store_true", help="Exit 1 when candidate promotion fails")
    args = parser.parse_args()
    try:
        history = load_tickets(ROOT / "data/history.csv", labeled=True)
        artifact = train(history, read_json(ROOT / "policy.json"))
    except (OSError, ValueError, KeyError, TypeError) as err:
        parser.error(str(err))
    print(json.dumps(artifact, indent=2, allow_nan=False))
    raise SystemExit(int(args.strict and artifact["selected"] != "candidate"))
