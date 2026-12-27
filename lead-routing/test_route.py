import json
import unittest
from pathlib import Path

from route import DEFAULT_INPUT, REVIEW, compare, preview_nj, route


class RoutingTests(unittest.TestCase):
    def setUp(self):
        self.data = json.loads(DEFAULT_INPUT.read_text(encoding="utf-8"))

    def decision(self, **fields):
        self.data["leads"] = [{"id": "test", **fields}]
        return route(self.data)["decisions"][0]

    def test_reference_batch(self):
        result = route(self.data)
        sample = Path(__file__).with_name("results.json")
        self.assertEqual(result, json.loads(sample.read_text(encoding="utf-8")))
        self.assertEqual(result["summary"]["routed"], 4)
        self.assertEqual(result["summary"]["manual_review"], 1)
        self.assertEqual([r["team"] for r in result["decisions"]],
                         ["Business sales", "West", "Northeast", "Business sales", REVIEW])

    def test_missing_state_blocks_wildcard(self):
        self.assertEqual(self.decision(segment="Business")["reason"], "Missing state")

    def test_whitespace_and_case(self):
        row = self.decision(state=" ca ", segment=" personal ")
        self.assertEqual(row["team"], "West")

    def test_missing_both_attributes(self):
        self.assertEqual(self.decision()["reason"], "Missing state and segment")

    def test_unmapped_region(self):
        row = self.decision(segment="Personal", state="TX")
        self.assertEqual(row["reason"], "No matching rule")
        self.assertIsNone(row["rule"])

    def test_invalid_state_format_routes_to_review(self):
        self.assertEqual(self.decision(state="123", segment="Business")["team"], REVIEW)

    def test_order_and_overlap(self):
        override = {"id": "local", "team": "Local", "states": ["NJ"], "segment": "Business"}
        self.data["rules"].insert(0, override)
        row = self.decision(state="NJ", segment="Business")
        self.assertEqual(row["team"], "Local")
        self.assertEqual(row["lower_priority_matches"], ["business"])

    def test_duplicate_ids_do_not_inflate_counts(self):
        for table in ("rules", "leads"):
            with self.subTest(table=table), self.assertRaisesRegex(ValueError, "duplicate"):
                route({**self.data, table: self.data[table] * 2})

    def test_malformed_rule_is_rejected(self):
        self.data["rules"][1]["states"] = "NJ"
        with self.assertRaisesRegex(ValueError, "state list"):
            route(self.data)

    def test_specialist_first_only_changes_the_new_jersey_owner(self):
        before = json.dumps(self.data)
        report = preview_nj(self.data, "first")
        self.assertEqual(json.dumps(self.data), before)
        self.assertEqual(report["summary"]["manual_review"], 1)
        self.assertEqual(report["impact"]["owner_changes"], 1)
        changed, = report["impact"]["changed_decisions"]
        self.assertEqual(changed["id"], "L-01")
        self.assertEqual(changed["previous_owner"], "Business sales")
        self.assertEqual(changed["proposed_owner"], "NJ business")
        self.assertEqual(changed["proposed_rules"], ["nj-specialist", "business"])

    def test_specialist_last_reports_hidden_overlap_without_false_transfer(self):
        report = preview_nj(self.data, "last")
        self.assertEqual(report["impact"]["owner_changes"], 0)
        changed, = report["impact"]["changed_decisions"]
        self.assertEqual(changed["proposed_rules"], ["business", "nj-specialist"])
        self.assertEqual(changed["proposed_owner"], "Business sales")
        self.assertEqual(report["summary"]["overlaps"], 1)

    def test_removing_territory_reports_only_new_manual_reviews(self):
        report = compare(self.data, self.data["rules"][1:])
        self.assertEqual(report["impact"]["new_manual_reviews"], 2)
        self.assertEqual(report["summary"]["manual_review"], 3)
        for change in report["impact"]["changed_decisions"]:
            self.assertEqual(change["proposed_rules"], [])
            self.assertEqual(change["reason"], "No matching rule")

    def test_identical_rule_set_has_no_operational_impact(self):
        report = compare(self.data, self.data["rules"])
        self.assertEqual(report["impact"]["changed_decisions"], [])
        self.assertEqual(report["impact"]["owner_changes"], 0)

    def test_invalid_proposal_cannot_create_partial_impact_report(self):
        with self.assertRaisesRegex(ValueError, "duplicate"):
            compare(self.data, self.data["rules"] * 2)
        with self.assertRaisesRegex(ValueError, "first or last"):
            preview_nj(self.data, "middle")

    def test_empty_batch(self):
        result = route({"leads": [], "rules": []})
        self.assertEqual(result["summary"]["received"], 0)
        self.assertEqual(result["decisions"], [])


if __name__ == "__main__":
    unittest.main()
