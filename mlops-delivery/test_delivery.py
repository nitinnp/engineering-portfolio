"""Exercise the full offline training and monitoring contract."""

import unittest
from copy import deepcopy
from io import StringIO
from unittest.mock import Mock

from model import ROOT, load_tickets, predict, read_json, score_profile, summarize
from monitor import monitor, staffing_plan
from train import evaluate, fit, train


class TicketInputTests(unittest.TestCase):
    def read(self, *lines):
        file = Mock()
        file.open.return_value = StringIO(
            "ticket_id,sequence,wait_minutes,reopen_count,affected_services,escalated\n"
            + "\n".join(lines)
        )
        return load_tickets(file, labeled=True)

    def test_reject_duplicate_id(self):
        with self.assertRaisesRegex(ValueError, "repeated"):
            self.read("T1,1,90,1,3,1", "T1,2,20,2,2,0")

    def test_reject_reversed_sequence(self):
        with self.assertRaisesRegex(ValueError, "increasing"):
            self.read("T1,2,90,1,3,1", "T2,1,20,2,2,0")

    def test_invalid_feature_label_or_width(self):
        for row in ["T1,1,-1,1,3,0", "T1,1,10,1,0,1", "T1,1,20,1,3,2", "T1,1,20,1,3"]:
            with self.subTest(row=row), self.assertRaises(ValueError):
                self.read(row)

    def test_unlabeled_feed_rejects_outcomes(self):
        with self.assertRaisesRegex(ValueError, "Unexpected columns"):
            load_tickets(ROOT / "data/history.csv", labeled=False)


class DeliveryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.policy = read_json(ROOT / "policy.json")
        cls.history = load_tickets(ROOT / "data/history.csv", labeled=True)
        cls.stable = load_tickets(ROOT / "data/stable.csv", labeled=False)
        cls.shifted = load_tickets(ROOT / "data/shifted.csv", labeled=False)
        cls.artifact = train(cls.history, cls.policy)

    def test_reproducible_run(self):
        self.assertEqual(train(self.history, self.policy), self.artifact)
        expected = read_json(ROOT / "artifact.json")
        self.assertEqual(self.artifact["input_sha256"], expected["input_sha256"])
        for name, metrics in self.artifact["holdout_metrics"].items():
            for key, value in metrics.items():
                self.assertAlmostEqual(value, expected["holdout_metrics"][name][key])

    def test_holdout_does_not_affect_fit(self):
        changed = deepcopy(self.history)
        for row in changed[360:]:
            row["x"][0] += 1000
            row["y"] = 1 - row["y"]
        retrained = train(changed, self.policy)
        self.assertNotEqual(self.artifact["input_sha256"], retrained["input_sha256"])
        self.assertEqual(self.artifact["models"], retrained["models"])
        self.assertEqual(self.artifact["models"]["candidate"]["reference"],
                         summarize(self.history[:360]))

    def test_gate_and_confusion_counts(self):
        self.assertEqual(self.artifact["selected"], "candidate")
        self.assertEqual(self.artifact["holdout_rows"], 120)
        metrics = self.artifact["holdout_metrics"]
        self.assertEqual(metrics["candidate"]["fn"], 10)
        self.assertEqual(metrics["baseline"]["fn"], 25)
        for values in metrics.values():
            self.assertEqual(sum(values[k] for k in ("tp", "tn", "fp", "fn")), 120)

    def test_failure_retains_wait_rule_and_its_score_reference(self):
        policy = deepcopy(self.policy)
        policy["promotion"]["min_per_class"] = 50
        rejected = train(self.history, policy)
        self.assertFalse(rejected["checks"]["both_classes_supported"])
        self.assertEqual(rejected["selected"], "baseline")
        self.assertEqual(rejected["training_scores"],
                         score_profile(rejected["models"]["baseline"], self.history[:360], .5))
        report = monitor(rejected, self.stable)
        self.assertEqual(report["batch"], score_profile(rejected["models"]["baseline"], self.stable, .5))

    def test_wait_rule_boundary(self):
        rule = self.artifact["models"]["baseline"]
        self.assertEqual(predict(rule, [119, 0, 1]), .2)
        self.assertEqual(predict(rule, [120, 0, 1]), .65)

    def test_training_and_holdout_need_labels_from_both_classes(self):
        negatives = [r for r in self.history if r["y"] == 0]
        with self.assertRaisesRegex(ValueError, "both classes"):
            fit(negatives, self.policy["training"])
        with self.assertRaisesRegex(ValueError, "both classes"):
            evaluate(self.artifact["models"]["baseline"], negatives, .5)

    def test_no_training_on_constant_features(self):
        rows = [dict(r, x=[0, *r["x"][1:]]) for r in self.history]
        with self.assertRaisesRegex(ValueError, "variance"):
            train(rows, self.policy)

    def test_stable_snapshot(self):
        report = monitor(self.artifact, self.stable)
        self.assertEqual(report["status"], "stable")
        self.assertEqual(report["alerts"], [])
        self.assertEqual(report, read_json(ROOT / "stable.json"))

    def test_shifted_batch_requests_review_without_changing_release(self):
        artifact = deepcopy(self.artifact)
        report = monitor(artifact, self.shifted)
        self.assertEqual(report["status"], "review")
        self.assertEqual(report["alerts"],
                         ["wait_minutes_sd", "reopen_count_sd", "mean_score", "flag_rate"])
        self.assertEqual(report, read_json(ROOT / "shifted.json"))
        self.assertEqual(artifact, self.artifact)

    def test_too_little_data_is_inconclusive(self):
        report = monitor(self.artifact, self.shifted[:99])
        self.assertEqual(report["status"], "insufficient_data")
        self.assertNotIn("changes", report)

    def test_reject_monitoring_window_overlapping_holdout(self):
        with self.assertRaisesRegex(ValueError, "holdout"):
            monitor(self.artifact, self.history[360:])

    def test_reject_inconsistent_model_and_artifact(self):
        for change in [{"features": []}, {"selected": "baseline"}, {"schema_version": 9},
                       {"checks": {}}]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                monitor({**self.artifact, **change}, self.stable)

    def test_drift_thresholds_include_exact_boundary(self):
        artifact = deepcopy(self.artifact)
        limits = artifact["policy"]["monitoring"]
        observed = monitor(artifact, self.stable)["changes"]["flag_rate"]
        limits["max_flag_rate_shift"] = observed
        self.assertEqual(monitor(artifact, self.stable)["status"], "stable")
        limits["max_flag_rate_shift"] -= .000001
        self.assertEqual(monitor(artifact, self.stable)["alerts"], ["flag_rate"])


    def test_shift_has_nineteen_unscheduled_reviews(self):
        report = monitor(self.artifact, self.shifted)
        self.assertEqual(report["staffing"], {"flagged": 139, "scheduled": 120,
                                             "capacity": 120, "overflow": 19, "spare_slots": 0})
        self.assertIn("19", report["next_step"])

    def test_full_staffing_does_not_clear_drift(self):
        report = monitor(self.artifact, self.shifted, capacity=139)
        self.assertEqual(report["staffing"]["overflow"], 0)
        self.assertEqual(report["status"], "review")
        self.assertIn("flag_rate", report["alerts"])

    def test_capacity_shortfall_blocks_otherwise_stable_batch(self):
        report = monitor(self.artifact, self.stable, capacity=79)
        self.assertEqual(report["status"], "review")
        self.assertEqual(report["alerts"], [])
        self.assertEqual(report["staffing"]["overflow"], 1)
        self.assertEqual(monitor(self.artifact, self.stable, capacity=80)["status"], "stable")

    def test_zero_staff_preserves_every_flagged_ticket_for_triage(self):
        plan = monitor(self.artifact, self.shifted, capacity=0, include_queue=True)["staffing"]
        self.assertEqual(plan["review_ids"], [])
        self.assertEqual(len(set(plan["overflow_ids"])), 139)

    def test_ranked_queue_prioritizes_risk_then_oldest_sequence_in_a_tie(self):
        rows = self.shifted[:4]
        plan = staffing_plan(rows, [.5, .49, .8, .5], .5, 2, include_queue=True)
        self.assertEqual(plan["review_ids"], [rows[2]["id"], rows[0]["id"]])
        self.assertEqual(plan["overflow_ids"], [rows[3]["id"]])

    def test_invalid_staffing_is_rejected_even_for_short_windows(self):
        for capacity in (-1, True, 1.5, "120"):
            with self.subTest(value=capacity), self.assertRaisesRegex(ValueError, "Capacity"):
                monitor(self.artifact, self.stable[:20], capacity=capacity)


if __name__ == "__main__":
    unittest.main()
