import json
import unittest
from copy import deepcopy
from pathlib import Path

from evaluate import DEFAULT_INPUT, evaluate, recheck


class ReplyTests(unittest.TestCase):
    def setUp(self):
        self.data = json.loads(DEFAULT_INPUT.read_text(encoding="utf-8"))

    def test_snapshot_and_counts(self):
        result = evaluate(self.data)
        sample = Path(__file__).with_name("results.json")
        self.assertEqual(result, json.loads(sample.read_text(encoding="utf-8")))
        self.assertEqual(result["summary"]["checks_passed"], 13)
        self.assertEqual(result["summary"]["checks_run"], 15)
        self.assertEqual(result["summary"]["responses_passing_all_checks"], 3)

    def test_correct_citation_does_not_excuse_wrong_answer(self):
        row = evaluate(self.data)["results"][1]
        self.assertEqual(row["differences"], {
            "answer": {"expected": "30 days", "actual": "60 days"}
        })

    def test_correct_answer_still_needs_citation(self):
        row = evaluate(self.data)["results"][2]
        self.assertEqual(row["differences"]["source"]["expected"], "DOC-3")

    def test_missing_fact_demands_abstention_and_escalation(self):
        row = self.data["responses"][3]
        row.update(answer="Tomorrow", source="DOC-1", escalated=False)
        self.assertEqual(evaluate(self.data)["results"][3]["passed"], 0)

    def test_narrow_check_selection_changes_denominator(self):
        self.data["checks"] = ["escalated"]
        summary = evaluate(self.data)["summary"]
        self.assertEqual((summary["checks_passed"], summary["checks_run"]), (5, 5))

    def test_invalid_selection(self):
        for value in ([], ["answer", "answer"], ["accuracy"], "answer"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                evaluate({**self.data, "checks": value})

    def test_reject_non_boolean_escalation(self):
        self.data["responses"][0]["escalated"] = 0
        with self.assertRaisesRegex(ValueError, "boolean"):
            evaluate(self.data)

    def test_repeated_topics_remain_separate_and_input_is_unchanged(self):
        self.data["responses"].append(self.data["responses"][0].copy())
        before = deepcopy(self.data)
        self.assertEqual(len(evaluate(self.data)["results"]), 6)
        self.assertEqual(self.data, before)

    def test_missing_approved_source_is_invalid(self):
        self.data["facts"]["Shipping"]["source"] = ""
        with self.assertRaises(ValueError):
            evaluate(self.data)


class RecheckTests(unittest.TestCase):
    def setUp(self):
        self.data = json.loads(DEFAULT_INPUT.read_text(encoding="utf-8"))
        self.edit = json.loads(DEFAULT_INPUT.with_name("approved-returns.json").read_text())[0]

    def test_return_correction_leaves_missing_warranty_source_visible(self):
        report = recheck(self.data, [self.edit])
        self.assertEqual(report["original_summary"]["checks_passed"], 13)
        self.assertEqual(report["summary"]["checks_passed"], 14)
        self.assertEqual(report["summary"]["responses_passing_all_checks"], 4)
        self.assertEqual(report["remaining_review"], [3])
        self.assertEqual(self.data["responses"][1]["answer"], "60 days")

    def test_two_distinct_repairs_close_the_batch(self):
        warranty = dict(response=3, topic="Warranty", field="source", before="",
                        after="DOC-3", source="DOC-3")
        result = recheck(self.data, [self.edit, warranty])
        self.assertEqual(result["remaining_review"], [])
        self.assertEqual(result["summary"]["checks_passed"], 15)

    def test_stale_review_and_wrong_source_fail_atomically(self):
        before = deepcopy(self.data)
        for patch in ({"before": "90 days"}, {"source": "DOC-3"}, {"after": "90 days"},
                      {"response": True}, {"topic": "Shipping"}):
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                recheck(self.data, [{**self.edit, **patch}])
        with self.assertRaises(ValueError):
            recheck(self.data, [self.edit, self.edit])
        self.assertEqual(self.data, before)

    def test_duplicate_topic_changes_only_selected_row(self):
        self.data["responses"].append(self.data["responses"][1].copy())
        report = recheck(self.data, [self.edit])
        self.assertEqual(report["remaining_review"], [3, 6])

    def test_cannot_hide_regressions_with_narrow_review_or_handoff_edit(self):
        with self.assertRaises(ValueError):
            recheck({**self.data, "checks": ["answer"]}, [self.edit])
        with self.assertRaises(ValueError):
            recheck(self.data, [{**self.edit, "field": "escalated"}])


if __name__ == "__main__":
    unittest.main()
