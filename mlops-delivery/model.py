"""Shared ticket schema and inference for training and monitoring."""

import csv
import json
import math
from pathlib import Path
from statistics import fmean, pstdev

ROOT = Path(__file__).resolve().parent
FEATURES = ("wait_minutes", "reopen_count", "affected_services")
LIMITS = ((0, 10080), (0, 100), (1, 1000))


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def load_tickets(path, *, labeled):
    schema = ["ticket_id", "sequence", *FEATURES] + (["escalated"] if labeled else [])
    rows, seen = [], set()
    with path.open(encoding="utf-8", newline="") as stream:
        reader = csv.DictReader(stream)
        if reader.fieldnames != schema:
            raise ValueError("Unexpected columns. Expected " + ", ".join(schema))
        for line, raw in enumerate(reader, 2):
            if None in raw or any(value is None for value in raw.values()):
                raise ValueError(f"Wrong number of fields on line {line}")
            ticket = raw["ticket_id"].strip()
            if not ticket or ticket in seen:
                raise ValueError(f"Missing or repeated ticket ID on line {line}")
            seen.add(ticket)
            seq = int(raw["sequence"])
            if seq < 1 or (rows and seq <= rows[-1]["sequence"]):
                raise ValueError("Sequence must be positive and strictly increasing")
            x = [int(raw[field]) for field in FEATURES]
            if any(not low <= value <= high for value, (low, high) in zip(x, LIMITS)):
                raise ValueError(f"Feature outside allowed range on line {line}")
            label = int(raw["escalated"]) if labeled else None
            if labeled and label not in (0, 1):
                raise ValueError("Escalation labels must be 0 or 1")
            rows.append({"id": ticket, "sequence": seq, "x": x, "y": label})
    if not rows:
        raise ValueError("Empty batch")
    return rows


def summarize(rows):
    columns = list(zip(*(row["x"] for row in rows)))
    return {"means": [fmean(c) for c in columns], "scales": [pstdev(c) for c in columns]}


def normalize(features, reference):
    if len(features) != len(FEATURES):
        raise ValueError("Unexpected feature count")
    return [(v - mean) / sd for v, mean, sd in
            zip(features, reference["means"], reference["scales"], strict=True)]


def sigmoid(value):
    e = math.exp(-abs(value))
    return 1 / (1 + e) if value >= 0 else e / (1 + e)


def predict(model, features):
    if model["kind"] == "wait_rule":
        return 0.65 if features[0] >= model["cutoff"] else 0.20
    if model["kind"] != "logistic":
        raise ValueError("Unexpected model type")
    z = normalize(features, model["reference"])
    return sigmoid(model["intercept"] + sum(
        value * weight for value, weight in zip(z, model["weights"], strict=True)
    ))


def score_profile(model, rows, threshold):
    return summarize_scores([predict(model, row["x"]) for row in rows], threshold)


def summarize_scores(scores, threshold):
    return {
        "mean_score": round(fmean(scores), 6),
        "flag_rate": round(fmean(p >= threshold for p in scores), 6),
    }
