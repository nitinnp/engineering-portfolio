"""Batch-local broker commissions. Monetary values are integer US cents."""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Iterable, Mapping
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from pyspark.sql import DataFrame, SparkSession


SCHEMA = """
    batch_id STRING, source_line INT, transaction_id STRING, broker_id STRING,
    movement STRING, premium_cents BIGINT, rate_bps INT
"""
BATCH = "DEMO_2026_01"
SAMPLE = (
    ("T001", "BR01", "ISSUE", 120000, 1000),
    ("t001", " br01 ", "issue", 120000, 1000),  # normalized duplicate
    ("T002", "BR01", "RETURN", 20000, 1000),
    ("T003", "BR02", "ISSUE", 10005, 1000),     # half-cent tie
    ("T004", "BR02", "ISSUE", 15000, 1000),
    ("T004", "BR02", "ISSUE", 16000, 1000),     # quarantine both versions
    ("T005", "BR03", "ISSUE", 0, 1000),
    ("T006", None, "ISSUE", 30000, 1000),
    ("T007", "BR03", "ISSUE", 30000, 3200),
    ("T008", "BR01", "OTHER", 30000, 1000),
)
TABLES = {"bronze", "silver", "exceptions", "gold"}


def settlement_plan(records: Iterable[Mapping], batch: str, expected_rows: int) -> dict:
    """Reconcile one small demo file before and after persistence, independent of Spark order."""
    batch_filter(batch)
    if type(expected_rows) is not int or expected_rows <= 0:
        raise ValueError("Expected a positive input row count")
    decisions, brokers, held = {}, Counter(), Counter()
    accepted = set()
    for record in records:
        line = record["source_line"]
        if record["batch_id"] != batch:
            raise ValueError("Mixed batches")
        if type(line) is not int or not 1 <= line <= expected_rows or line in decisions:
            raise ValueError("Invalid or repeated source line")
        outcome, cents = record["outcome"], record["commission_cents"]
        key, broker = record["transaction_id"], record["broker_id"]
        if outcome == "accepted":
            if not key or not broker or type(cents) is not int or key in accepted:
                raise ValueError("Invalid or repeated payable movement")
            accepted.add(key)
            brokers[broker] += cents
        else:
            if cents is not None or not outcome:
                raise ValueError("An excluded line must have a reason and no payable amount")
            held[outcome] += 1
        decisions[line] = dict(record)
    if len(decisions) != expected_rows:
        raise ValueError("Missing source lines")
    return {
        "batch_id": batch, "accepted": len(accepted), "excluded": sum(held.values()),
        "reasons": dict(sorted(held.items())), "broker_net_cents": dict(sorted(brokers.items())),
        "net_cents": sum(brokers.values()),
        "decisions": [decisions[line] for line in sorted(decisions)],
    }


def batch_filter(batch: str) -> str:
    if not isinstance(batch, str) or not re.fullmatch(r"DEMO_[A-Z0-9_]{1,32}", batch):
        raise ValueError("Invalid demo batch identifier")
    return f"batch_id = '{batch}'"


def sample_batch(spark: SparkSession, batch: str = BATCH) -> DataFrame:
    batch_filter(batch)
    rows = [(batch, n, *fields) for n, fields in enumerate(SAMPLE, 1)]
    return spark.createDataFrame(rows, SCHEMA)


def classify(raw: DataFrame) -> DataFrame:
    """Retain one outcome per input line, including both sides of a conflict."""
    from pyspark.sql import Window, functions as F

    def clean(name):
        return F.upper(F.trim(F.col(name))).alias(name)

    normalized = raw.select(
        "batch_id", "source_line", clean("transaction_id"), clean("broker_id"),
        clean("movement"), "premium_cents", "rate_bps",
    )
    group = Window.partitionBy("batch_id", "transaction_id")
    payload = F.struct("broker_id", "movement", "premium_cents", "rate_bps")
    # Compare complete, normalized payloads. A mismatch holds the entire key.
    divergent = ~F.min(payload).over(group).eqNullSafe(F.max(payload).over(group))
    repeated = F.row_number().over(group.orderBy("source_line")) > 1
    reason = (
        F.when(~F.coalesce(F.col("transaction_id").rlike(r"^T[0-9]{3,12}$"), F.lit(False)), "invalid_id")
        .when(divergent, "conflict")
        .when(~F.coalesce(F.col("broker_id").rlike(r"^BR[0-9]{2,8}$"), F.lit(False)), "invalid_broker")
        .when(~F.coalesce(F.col("movement").isin("ISSUE", "RETURN"), F.lit(False)), "invalid_movement")
        .when(~F.coalesce(F.col("premium_cents").between(1, 1_000_000_000), F.lit(False)), "invalid_premium")
        .when(~F.coalesce(F.col("rate_bps").between(1, 3000), F.lit(False)), "invalid_rate")
        .when(repeated, "duplicate")
        .otherwise("accepted")
    )
    # Add half the denominator before integer division. Sign is applied last,
    # so an equal return exactly reverses a half-cent issue.
    magnitude = F.expr("(premium_cents * rate_bps + 5000) DIV 10000")
    signed = F.when(F.col("movement") == "RETURN", -magnitude).otherwise(magnitude)
    return (normalized.withColumn("outcome", reason)
            .withColumn("commission_cents", F.when(F.col("outcome") == "accepted", signed)))


def broker_totals(silver: DataFrame) -> DataFrame:
    from pyspark.sql import functions as F

    return (silver.where("outcome = 'accepted'").groupBy("batch_id", "broker_id")
            .agg(F.count("*").alias("transactions"),
                 F.sum("commission_cents").alias("net_commission_cents")))


def replace_batch(frame: DataFrame, layer: str, batch: str) -> None:
    """One Delta commit per layer. Replace the entire batch, including removed rows."""
    if layer not in TABLES:
        raise ValueError("Unknown layer")
    predicate = batch_filter(batch)
    table = "broker_commission_demo." + layer
    (frame.limit(0).write.format("delta").mode("ignore")
     .partitionBy("batch_id").saveAsTable(table))
    (frame.write.format("delta").mode("overwrite").option("replaceWhere", predicate)
     .saveAsTable(table))
