import json
import tempfile
import unittest
from decimal import Decimal
from pathlib import Path

from reconcile import draft_follow_up, money, reconcile

HERE = Path(__file__).parent


class ReconciliationTests(unittest.TestCase):
    def run_rows(self, bills, payments):
        with tempfile.TemporaryDirectory() as folder:
            invoice = Path(folder) / "bills.csv"
            receipt = Path(folder) / "payments.csv"
            invoice.write_text("invoice_id,amount\n" + bills, encoding="utf-8")
            receipt.write_text("receipt_id,invoice_id,amount\n" + payments, encoding="utf-8")
            return reconcile(invoice, receipt)

    def test_example(self):
        actual = reconcile(HERE / "invoices.csv", HERE / "receipts.csv")
        self.assertEqual(actual, json.loads((HERE / "expected.json").read_text()))
        self.assertEqual(actual["outstanding"], "1410.00")
        self.assertEqual(actual["overpayments"], "30.00")
        self.assertEqual(actual["invoices_to_review"], 3)
        self.assertEqual(actual["invoices"][2]["received"], "250.00")

    def test_largest_shortfall_appears_first_and_draft_is_a_preview(self):
        report = reconcile(HERE / "invoices.csv", HERE / "receipts.csv")
        self.assertEqual(report["follow_up_order"], ["INV-104", "INV-102"])
        draft = draft_follow_up(report, "INV-104")
        self.assertEqual(draft["status"], "Draft only")
        self.assertIn("$1,250.00 outstanding on invoice INV-104", draft["body"])
        self.assertNotIn("draft", report)

    def test_partial_receipts_reduce_draft_and_settlement_removes_it(self):
        rows = "r1,A,45\nr2,A,5"
        self.assertEqual(draft_follow_up(self.run_rows("A,130", rows), "A")["balance"], "80.00")
        with self.assertRaisesRegex(ValueError, "outstanding"):
            draft_follow_up(self.run_rows("A,130", rows + "\nr3,A,80"), "A")

    def test_credit_and_unknown_reference_cannot_generate_a_request(self):
        report = self.run_rows("A,5\nB,8", "r1,B,9")
        for ref in ("B", "C"):
            with self.subTest(ref=ref), self.assertRaisesRegex(ValueError, "outstanding"):
                draft_follow_up(report, ref)

    def test_unapplied_cash_blocks_a_premature_request(self):
        report = self.run_rows("A,45", "r1,unknown,45")
        with self.assertRaisesRegex(ValueError, "unapplied"):
            draft_follow_up(report, "A")

    def test_equal_balances_use_reference_order_and_reject_multiline_subject(self):
        report = self.run_rows('B,5\nA,5\n"C\nD",5', "")
        self.assertEqual(report["follow_up_order"], ["A", "B", "C\nD"])
        with self.assertRaisesRegex(ValueError, "printable"):
            draft_follow_up(report, "C\nD")

    def test_round_each_receipt_before_summing(self):
        self.assertEqual(money("1.005"), Decimal("1.01"))
        report = self.run_rows("A,0.02", "r1,A,0.005\nr2,A,0.005")
        self.assertEqual(report["invoices"][0]["finding"], "Matched")

    def test_unknown_invoice_is_isolated(self):
        result = self.run_rows("A,25", "r1,B,25")
        self.assertEqual(result["outstanding"], "25.00")
        self.assertEqual(result["unapplied_receipts"], [
            {"receipt_id": "r1", "invoice_id": "B", "amount": "25.00"}
        ])

    def test_duplicate_keys(self):
        for bills, payments in [("A,1\nA,1", ""), ("A,1", "r,A,1\nr,A,1")]:
            with self.subTest(bills=bills), self.assertRaisesRegex(ValueError, "Duplicate"):
                self.run_rows(bills, payments)

    def test_bad_amounts(self):
        for value in ("-10", "0", "0.004", "NaN", "1e3", "1,000", "", "1.1234567"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                money(value)

    def test_malformed_receipt_reports_line(self):
        with self.assertRaisesRegex(ValueError, "payments.csv line 3"):
            self.run_rows("A,12", "r1,A,3\nr2,,4")


if __name__ == "__main__":
    unittest.main()
