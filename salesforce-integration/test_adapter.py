from datetime import timedelta
import sqlite3
import unittest
from urllib.parse import unquote_plus

from adapter import AmbiguousLead, IntegrationError, Response, sync_cases, upsert_lead
from demo import END, NEXT, ROOT, START, SandboxDouble, page


class SalesforceTests(unittest.TestCase):
    def setUp(self):
        self.fake = SandboxDouble()
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)

    def test_upsert_uses_only_approved_fields_and_stable_id(self):
        for outcome in ("created", "updated"):
            self.assertEqual(upsert_lead(self.fake, "A-1", "Sample", "Example"), outcome)
        self.assertEqual(len(self.fake.leads), 1)
        self.assertEqual(self.fake.calls[0].path, f"{ROOT}/sobjects/Lead/Intake_ID__c/A-1")
        self.assertEqual(self.fake.calls[0].body, {"Company": "Sample", "LastName": "Example"})

    def test_bad_identifier_stops_before_transport(self):
        with self.assertRaises(ValueError):
            upsert_lead(self.fake, "x/y", "Sample", "Example")
        self.assertEqual(self.fake.calls, [])

    def test_conflict_is_not_a_success(self):
        with self.assertRaises(IntegrationError):
            upsert_lead(lambda request: Response(300), "A", "Co", "Demo")

    def test_page_following_and_resume(self):
        self.assertEqual(sync_cases(self.fake, self.db, START, END), 2)
        self.assertEqual(self.fake.calls[-1].path, NEXT)
        queries = []

        def empty(request):
            queries.append(unquote_plus(request.path))
            return Response(200, {"done": True, "records": []})

        self.assertEqual(sync_cases(empty, self.db, START, END + timedelta(days=1)), 0)
        self.assertIn("SystemModstamp >= 2026-01-02T00:00:00Z", queries[0])

    def test_bad_second_page_rolls_back_then_retry_succeeds(self):
        replies = iter([page("A", False), Response(503)])
        with self.assertRaises(IntegrationError):
            sync_cases(lambda request: next(replies), self.db, START, END)
        for table in ("cases", "cursor"):
            self.assertEqual(self.db.execute(f"SELECT count(*) FROM {table}").fetchone()[0], 0)
        self.assertEqual(sync_cases(self.fake, self.db, START, END), 2)

    def test_reject_repeated_or_external_locator(self):
        for path in (NEXT, "https://invalid.example/query/demo"):
            def broken(request):
                return Response(200, {"done": False, "records": [], "nextRecordsUrl": path})
            with self.assertRaises(IntegrationError):
                sync_cases(broken, self.db, START, END)

    def test_invalid_record_and_time_window(self):
        with self.assertRaises(IntegrationError):
            sync_cases(lambda request: Response(200, {"done": True, "records": [{}]}),
                       self.db, START, END)
        with self.assertRaises(ValueError):
            sync_cases(self.fake, self.db, END, START)

    def test_ambiguous_match_is_distinct_and_redacted(self):
        with self.assertRaises(AmbiguousLead) as caught:
            upsert_lead(lambda req: Response(300, {"contacts": ["private"]}), "A", "Company", "Demo")
        self.assertNotIn("private", str(caught.exception))

    def test_unverified_creation_is_never_reported_as_success(self):
        for body in (None, {}, {"success": "true"}, ["invalid"]):
            with self.subTest(body=body), self.assertRaises(IntegrationError):
                upsert_lead(lambda req: Response(201, body), "A", "Company", "Demo")

    def test_incomplete_window_does_not_advance_existing_cursor(self):
        self.assertEqual(sync_cases(self.fake, self.db, START, END), 2)
        incomplete = page("DEMO-03", True)
        incomplete.body["records"][0]["SystemModstamp"] = "2026-01-02T12:00:00Z"
        with self.assertRaisesRegex(IntegrationError, "Incomplete"):
            sync_cases(lambda req: incomplete, self.db, START, END + timedelta(days=1))
        self.assertEqual(self.db.execute("SELECT stamp FROM cursor").fetchone()[0], "2026-01-02T00:00:00Z")
        self.assertEqual(self.db.execute("SELECT count(*) FROM cases").fetchone()[0], 2)

    def test_duplicate_ids_across_pages_cannot_mask_missing_records(self):
        pages = iter([page("A", False), page("A", True)])
        with self.assertRaisesRegex(IntegrationError, "repeated"):
            sync_cases(lambda req: next(pages), self.db, START, END)
        self.assertEqual(self.db.execute("SELECT count(*) FROM cases").fetchone()[0], 0)
        self.assertEqual(self.db.execute("SELECT count(*) FROM cursor").fetchone()[0], 0)

    def test_inconsistent_size_or_final_locator_discards_whole_window(self):
        for malformed in ({"totalSize": 3}, {"totalSize": True}, {"nextRecordsUrl": NEXT}):
            last = page("B", True)
            last.body.update(malformed)
            pages = iter([page("A", False), last])
            with self.subTest(malformed=malformed), self.assertRaises(IntegrationError):
                sync_cases(lambda req: next(pages), self.db, START, END)
            self.assertEqual(self.db.execute("SELECT count(*) FROM cases").fetchone()[0], 0)

    def test_out_of_window_or_unreadable_timestamp_rolls_back_first_page(self):
        for stamp in ("bad timestamp", "2026-01-02T00:00:00Z", "2026-01-01T00:05:00"):
            last = page("B", True)
            last.body["records"][0]["SystemModstamp"] = stamp
            pages = iter([page("A", False), last])
            with self.subTest(stamp=stamp), self.assertRaises(IntegrationError):
                sync_cases(lambda req: next(pages), self.db, START, END)
            self.assertEqual(self.db.execute("SELECT count(*) FROM cases").fetchone()[0], 0)
