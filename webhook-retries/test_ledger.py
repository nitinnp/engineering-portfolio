import json
import tempfile
import unittest
from unittest.mock import patch
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from ledger import process

HERE = Path(__file__).parent
EXAMPLE = json.loads((HERE / "events.json").read_text(encoding="utf-8"))
ONE = EXAMPLE[0]


class LedgerTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.db = str(Path(folder.name) / "test.sqlite")

    def test_sample(self):
        result = process(EXAMPLE)
        self.assertEqual(result["ledger_total_cents"], 26500)
        self.assertEqual(result["skipped"], 2)
        self.assertEqual(result, json.loads((HERE / "expected.json").read_text()))

    def test_replay_after_restart(self):
        process(EXAMPLE, self.db)
        replay = process(EXAMPLE, self.db)
        self.assertEqual(replay["skipped"], 5)
        self.assertEqual(replay["ledger_total_cents"], 26500)

    def test_decision_trace_separates_deliveries_from_new_money(self):
        batch = process(EXAMPLE)
        self.assertEqual((batch["opening_cents"], batch["posted_count"], batch["posted_cents"]),
                         (0, 3, 26500))
        self.assertEqual([d["change_cents"] for d in batch["deliveries"]], [12500, 0, 8400, 0, 5600])
        self.assertEqual([d["balance_cents"] for d in batch["deliveries"]], [12500, 12500, 20900, 20900, 26500])

    def test_full_replay_preserves_every_running_balance(self):
        process(EXAMPLE, self.db)
        replay = process(EXAMPLE, self.db)
        self.assertEqual((replay["opening_cents"], replay["posted_count"], replay["posted_cents"]),
                         (26500, 0, 0))
        self.assertEqual([r["balance_cents"] for r in replay["deliveries"]], [26500] * 5)

    def test_conflict_then_new_payment_only_adds_new_money(self):
        process([ONE], self.db)
        batch = process([dict(ONE, cents=25), EXAMPLE[2]], self.db)
        self.assertEqual(batch["review"], 1)
        self.assertEqual(batch["posted_cents"], 8400)
        self.assertEqual(batch["ledger_total_cents"], 20900)

    def test_failed_movement_control_rolls_back_real_posting(self):
        from ledger import record

        def incorrect_decision(db, event):
            record(db, event)
            return "Skip retry"

        process([ONE], self.db)
        with patch("ledger.record", incorrect_decision), self.assertRaisesRegex(RuntimeError, "reconcile"):
            process([EXAMPLE[2]], self.db)
        self.assertEqual(process([EXAMPLE[2]], self.db)["posted_cents"], 8400)

    def test_batch_and_opening_totals_can_exceed_one_sqlite_integer(self):
        maximum = 2**63 - 1
        process([dict(row, cents=maximum) for row in (ONE, EXAMPLE[2])], self.db)
        self.assertEqual(process([], self.db)["opening_cents"], 2 * maximum)

    def test_conflicting_payment_or_event_never_changes_balance(self):
        changed = dict(ONE, event_id="evt-90", cents=50)
        batch = [ONE, changed, changed, dict(ONE, payment_id="pay-other")]
        result = process(batch)
        self.assertEqual(result["review"], 3)
        self.assertEqual(result["ledger_cents"], {"pay-04": 12500})

    def test_atomic_rollback(self):
        process([ONE], self.db)
        with self.assertRaises(ValueError):
            process([EXAMPLE[2], dict(ONE, cents=True)], self.db)
        self.assertEqual(process([], self.db)["ledger_cents"], {"pay-04": 12500})

    def test_invalid_fields(self):
        for bad in [None, {}, dict(ONE, event_id=" "), dict(ONE, cents=0), dict(ONE, cents=2**63)]:
            with self.subTest(event=bad), self.assertRaises(ValueError):
                process([bad])

    def test_two_writers_post_once(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: process([ONE], self.db), range(2)))
        self.assertEqual(sum(r["skipped"] for r in results), 1)
        self.assertEqual(process([], self.db)["ledger_total_cents"], 12500)


if __name__ == "__main__":
    unittest.main()
