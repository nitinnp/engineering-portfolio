import json
import unittest

from report import compare_models, read, report, tags


def campaign(result, source):
    return next(row for row in result["campaigns"] if row["source"] == source)


class AttributionTests(unittest.TestCase):
    def setUp(self):
        self.data = json.loads(read("fixture.json"))

    def test_reference_and_reconciliation(self):
        result = report(self.data)
        self.assertEqual(result, json.loads(read("results.json")))
        self.assertEqual(result["summary"], {
            "orders": 6, "net_cents": 64500, "campaign_net_cents": 40000,
            "unassigned_net_cents": 24500, "reported_spend_cents": 11000,
        })
        self.assertEqual(len({r["order_id"] for r in result["audit"]}), 6)

    def test_comparison_identifies_the_order_and_refund_adjusted_amount(self):
        result = compare_models(self.data)
        self.assertEqual(result["reassigned_cents"], 22000)
        self.assertEqual(result["reassigned_percent"], "34.11")
        change, = result["changes"]
        self.assertEqual((change["order_id"], change["first_visit"], change["last_visit"]),
                         ("O01", "V01", "V02"))
        self.assertEqual((change["from"]["source"], change["to"]["source"]), ("search", "newsletter"))

    def test_shorter_lookback_eliminates_the_shift(self):
        result = compare_models({**self.data, "lookback_days": 1})
        self.assertEqual(result["changes"], [])
        self.assertEqual(result["reassigned_percent"], "0.00")

    def test_different_visit_ids_in_the_same_campaign_do_not_move_money(self):
        self.data["visits"][1]["url"] = self.data["visits"][0]["url"]
        self.assertEqual(compare_models(self.data)["reassigned_cents"], 0)

    def test_campaign_name_change_with_same_source_still_counts(self):
        self.data["visits"][1]["url"] = self.data["visits"][0]["url"].replace("spring", "summer")
        change, = compare_models(self.data)["changes"]
        self.assertEqual((change["from"]["campaign"], change["to"]["campaign"]), ("spring", "summer"))

    def test_fully_refunded_sales_do_not_generate_an_undefined_percentage(self):
        for order in self.data["orders"]:
            order["refund_cents"] = order["gross_cents"]
        result = compare_models(self.data)
        self.assertEqual(result["changes"], [])
        self.assertIsNone(result["reassigned_percent"])

    def test_opposite_shifts_remain_visible_even_when_campaign_net_does_not_change(self):
        search, email = self.data["visits"][:2]
        self.data["visits"].extend([
            dict(search, id="V10", visitor="G", url=email["url"]),
            dict(email, id="V11", visitor="G", url=search["url"]),
        ])
        self.data["orders"].append(dict(self.data["orders"][0], id="O07", visitor="G"))
        result = compare_models(self.data)
        self.assertEqual(result["first_campaigns"], result["last_campaigns"])
        self.assertEqual(result["reassigned_cents"], 44000)
        self.assertEqual([row["order_id"] for row in result["changes"]], ["O01", "O07"])

    def test_first_versus_last_does_not_change_revenue_or_duplicate_spend(self):
        first, last = (report(self.data, model) for model in ("first", "last"))
        self.assertEqual(first["summary"], last["summary"])
        self.assertEqual(campaign(first, "search")["net_cents"], 40000)
        self.assertEqual(campaign(first, "search")["spend_cents"], 6000)
        self.assertEqual(campaign(first, "search")["roas"], 6.67)
        self.assertEqual(campaign(last, "search")["roas"], 3.0)
        self.assertEqual(campaign(last, "newsletter")["roas"], 11.0)

    def test_later_untagged_visit_does_not_steal_credit(self):
        self.assertEqual(report(self.data)["audit"][0]["visit_id"], "V02")

    def test_future_visit_cannot_win(self):
        self.assertEqual(report(self.data)["audit"][1]["visit_id"], "V04")

    def test_missing_tag_cases_stay_distinct(self):
        rows = report(self.data)["audit"]
        self.assertEqual([r["kind"] for r in rows[2:5]], ["untagged", "unmatched", "incomplete"])

    def test_inclusive_window(self):
        self.data["visits"][5]["at"] = "2026-04-06T12:30:00Z"
        self.assertEqual(report(self.data)["audit"][3]["visit_id"], "V06")
        self.data["visits"][5]["at"] = "2026-04-06T12:29:59Z"
        self.assertIsNone(report(self.data)["audit"][3]["visit_id"])

    def test_tied_timestamps_resolve_by_id(self):
        self.data["visits"][0]["at"] = self.data["visits"][1]["at"]
        self.data["visits"].reverse()
        self.assertEqual(report(self.data)["audit"][0]["visit_id"], "V01")

    def test_full_refund_and_absent_cost(self):
        community = campaign(report(self.data), "community")
        self.assertEqual((community["orders"], community["net_cents"]), (1, 0))
        self.assertIsNone(community["roas"])
        self.assertIsNone(community["spend_cents"])

    def test_campaign_with_no_orders_and_zero_cost(self):
        self.assertEqual(campaign(report(self.data), "display")["roas"], 0.0)
        self.data["spend"][2]["cents"] = 0
        self.assertIsNone(campaign(report(self.data), "display")["roas"])

    def test_tag_normalization_and_ambiguity(self):
        self.assertEqual(tags("/?UTM_source=SOCIAL&utm_medium=CpC&utm_campaign=A+B"),
                         ("tagged", "social", "cpc", "a b"))
        with self.assertRaises(ValueError):
            tags("/?utm_source=a&UTM_SOURCE=b")

    def test_duplicate_records_fail(self):
        for key in ("orders", "visits", "spend"):
            with self.subTest(table=key), self.assertRaises(ValueError):
                report({**self.data, key: self.data[key] * 2})

    def test_invalid_money(self):
        for value in (-1, True, 2.5, 24001):
            self.data["orders"][0]["refund_cents"] = value
            with self.subTest(value=value), self.assertRaises(ValueError):
                report(self.data)

    def test_invalid_model_and_window(self):
        with self.assertRaises(ValueError):
            report(self.data, "unknown")
        with self.assertRaises(ValueError):
            report({**self.data, "lookback_days": 0})

    def test_empty_inputs(self):
        result = report({"visits": [], "orders": [], "spend": [], "lookback_days": 30})
        self.assertEqual(result["summary"]["net_cents"], 0)
        self.assertEqual(result["campaigns"], [])


if __name__ == "__main__":
    unittest.main()
