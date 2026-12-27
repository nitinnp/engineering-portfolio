"""Local Spark transformations and the Delta writer contract, without a workspace."""

from collections import Counter
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import MagicMock

from commissions import BATCH, SAMPLE, SCHEMA, batch_filter, broker_totals, classify, replace_batch, sample_batch, settlement_plan


def sample_decisions():
    """Independent expected outcomes for checking the summary without a Spark runtime."""
    expected = [
        ("accepted", 12000), ("duplicate", None), ("accepted", -2000), ("accepted", 1001),
        ("conflict", None), ("conflict", None), ("invalid_premium", None),
        ("invalid_broker", None), ("invalid_rate", None), ("invalid_movement", None),
    ]
    return [
        dict(batch_id=BATCH, source_line=i, transaction_id=row[0].upper(), broker_id=row[1],
             outcome=outcome, commission_cents=cents)
        for i, (row, (outcome, cents)) in enumerate(zip(SAMPLE, expected, strict=True), 1)
    ]


class FixtureTests(unittest.TestCase):
    def test_replay_in_different_order_preserves_every_decision(self):
        rows = sample_decisions()
        plan = settlement_plan(rows, BATCH, 10)
        self.assertEqual(plan, settlement_plan(reversed(rows), BATCH, 10))
        self.assertEqual((plan["accepted"], plan["excluded"], plan["net_cents"]), (3, 7, 11001))
        self.assertEqual(plan["reasons"]["conflict"], 2)
        self.assertEqual(plan["broker_net_cents"], {"BR01": 10000, "BR02": 1001})

    def test_offsetting_changes_do_not_pass_as_an_identical_replay(self):
        rows = sample_decisions()
        original = settlement_plan(rows, BATCH, 10)
        rows[0]["commission_cents"] -= 1
        rows[2]["commission_cents"] += 1
        changed = settlement_plan(rows, BATCH, 10)
        self.assertEqual(original["broker_net_cents"], changed["broker_net_cents"])
        self.assertNotEqual(original, changed)

    def test_external_row_count_detects_incomplete_file(self):
        with self.assertRaisesRegex(ValueError, "Missing"):
            settlement_plan(sample_decisions()[:-1], BATCH, 10)

    def test_repeated_lines_or_different_batches_stop_the_summary(self):
        for edit in ({"source_line": 1}, {"batch_id": "DEMO_NEXT"}):
            rows = sample_decisions()
            rows[1].update(edit)
            with self.subTest(edit=edit), self.assertRaises(ValueError):
                settlement_plan(rows, BATCH, 10)

    def test_duplicate_payment_and_cash_on_excluded_rows_rejected(self):
        for edit in ({"commission_cents": 12000}, {"outcome": "accepted", "commission_cents": 12000}):
            rows = sample_decisions()
            rows[1].update(edit)
            with self.subTest(edit=edit), self.assertRaises(ValueError):
                settlement_plan(rows, BATCH, 10)

    def test_independent_decimal_reference(self):
        expected = Counter()
        for index in (0, 2, 3):
            _, broker, kind, premium, rate = SAMPLE[index]
            cents = (Decimal(premium) * rate / 10000).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
            expected[broker] += int(cents) * (-1 if kind == "RETURN" else 1)
        self.assertEqual(dict(expected), {"BR01": 10000, "BR02": 1001})

    def test_invalid_predicate_and_table_stop_before_write(self):
        frame = MagicMock()
        for batch in ("all", "DEMO_X' OR 1=1", "", None):
            with self.assertRaises(ValueError):
                batch_filter(batch)
        with self.assertRaises(ValueError):
            replace_batch(frame, "elsewhere", BATCH)
        self.assertFalse(frame.mock_calls)

    def test_delta_writer_limits_overwrite_to_one_batch(self):
        frame = MagicMock()
        replace_batch(frame, "silver", BATCH)
        target = frame.write.format.return_value
        frame.write.format.assert_called_once_with("delta")
        target.mode.assert_called_once_with("overwrite")
        target.mode.return_value.option.assert_called_once_with("replaceWhere", batch_filter(BATCH))
        target.mode.return_value.option.return_value.saveAsTable.assert_called_once_with(
            "broker_commission_demo.silver"
        )


class CommissionTests(unittest.TestCase):
    def test_split_and_recombined_frames_match_the_original_plan(self):
        def plan(frame):
            return settlement_plan((row.asDict() for row in frame.toLocalIterator()), BATCH, len(SAMPLE))

        accepted = self.checked.where("outcome = 'accepted'")
        excluded = self.checked.where("outcome <> 'accepted'")
        after = plan(accepted.unionByName(excluded))
        self.assertEqual(after, plan(self.checked))
        self.assertEqual(after["net_cents"], 11001)
        self.assertEqual([r["source_line"] for r in after["decisions"] if r["outcome"] == "accepted"],
                         [1, 3, 4])

    @classmethod
    def setUpClass(cls):
        from pyspark.sql import SparkSession

        tmp = TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.spark = (SparkSession.builder.master("local[2]").appName("commission-checks")
                     .config("spark.ui.enabled", "false")
                     .config("spark.sql.shuffle.partitions", "2")
                     .config("spark.sql.ansi.enabled", "true")
                     .config("spark.sql.warehouse.dir", Path(tmp.name).as_uri())
                     .getOrCreate())
        cls.addClassCleanup(cls.spark.stop)
        cls.spark.sparkContext.setLogLevel("ERROR")
        cls.raw = sample_batch(cls.spark)
        cls.checked = classify(cls.raw).cache()
        cls.addClassCleanup(cls.checked.unpersist)
        cls.rows = {r.source_line: r for r in cls.checked.collect()}

    def test_every_source_line_accounted_for(self):
        self.assertEqual(set(self.rows), set(range(1, 11)))
        counts = Counter(r.outcome for r in self.rows.values())
        self.assertEqual(counts, {"accepted": 3, "duplicate": 1, "conflict": 2,
                                  "invalid_premium": 1, "invalid_broker": 1,
                                  "invalid_rate": 1, "invalid_movement": 1})
        for row in self.rows.values():
            self.assertEqual(row.commission_cents is None, row.outcome != "accepted")

    def test_normalized_duplicates_and_conflicts(self):
        self.assertEqual(self.rows[1].outcome, "accepted")
        self.assertEqual(self.rows[2].outcome, "duplicate")
        self.assertEqual(self.rows[2].broker_id, "BR01")
        self.assertEqual([self.rows[i].outcome for i in (5, 6)], ["conflict", "conflict"])

    def test_only_accepted_transactions_reach_gold(self):
        result = {r.broker_id: (r.transactions, r.net_commission_cents)
                  for r in broker_totals(self.checked).collect()}
        self.assertEqual(result, {"BR01": (2, 10000), "BR02": (1, 1001)})

    def test_replay_is_independent_of_spark_partition_order(self):
        replay = classify(self.raw.repartition(3)).collect()
        self.assertCountEqual(replay, self.rows.values())

    def test_same_key_in_distinct_batches_and_half_cent_return(self):
        rows = [(BATCH, 1, "T500", "BR02", "ISSUE", 10005, 1000),
                ("DEMO_NEXT", 1, "T500", "BR02", "RETURN", 10005, 1000)]
        result = classify(self.spark.createDataFrame(rows, SCHEMA)).collect()
        self.assertEqual({r.batch_id: r.commission_cents for r in result},
                         {BATCH: 1001, "DEMO_NEXT": -1001})

    def test_nulls_and_out_of_policy_values_are_quarantined(self):
        rows = [(BATCH, 1, None, "BR02", "ISSUE", 10005, 1000),
                (BATCH, 2, "T600", "BR02", "ISSUE", None, 1000),
                (BATCH, 3, "T601", "BR02", "ISSUE", 10005, None),
                (BATCH, 4, "T602", "BR02", "ISSUE", 1_000_000_001, 1000)]
        result = classify(self.spark.createDataFrame(rows, SCHEMA)).collect()
        self.assertCountEqual([r.outcome for r in result],
                              ["invalid_id", "invalid_premium", "invalid_rate", "invalid_premium"])


if __name__ == "__main__":
    unittest.main()
