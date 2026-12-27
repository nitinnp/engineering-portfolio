import sqlite3
import unittest

from pilot import Pilot, SandboxDouble
from adapter import Response, ROOT


FORM = {"source_id": "WEB-42", "company": "Sample Works", "last_name": "Example",
        "inquiry": "Please send pricing"}


class PilotTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.crm = SandboxDouble()
        self.pilot = Pilot(self.db, self.crm)

    def post(self, **updates):
        return self.pilot.handle("POST", "/v1/leads", {**FORM, **updates})

    def approve(self):
        self.post()
        self.pilot.review("WEB-42", "reviewer-1", "approved")

    def test_duplicate_key_normalization_preserves_one_row(self):
        self.assertEqual(self.post().status, 201)
        replay = self.post(source_id="web-42", company=" Sample Works ")
        self.assertEqual(replay.status, 200)
        self.assertEqual(replay.body, {"id": "WEB-42", "receipt": "duplicate"})
        self.assertEqual(len(self.pilot.pending()), 1)

    def test_changed_payload_never_mutates_approved_fields(self):
        self.approve()
        self.assertEqual(self.post(company="Other").status, 409)
        self.assertEqual(self.pilot.deliver("WEB-42"), "created")
        self.assertEqual(self.crm.calls[0].body, {"Company": "Sample Works", "LastName": "Example"})
        self.assertEqual(self.crm.calls[0].path, ROOT + "/sobjects/Lead/Intake_ID__c/WEB-42")

    def test_invalid_inputs_and_client_approval_are_rejected(self):
        for change in [{"source_id": "a/b"}, {"company": None}, {"last_name": " "},
                       {"state": "approved"}, {"inquiry": "x" * 501}]:
            with self.subTest(change=change):
                self.assertEqual(self.post(**change).status, 400)
        self.assertEqual(self.pilot.pending(), [])
        self.assertEqual(self.crm.calls, [])

    def test_public_boundary_has_no_approval_endpoint(self):
        self.assertEqual(self.pilot.handle("POST", "/v1/review", FORM).status, 404)
        self.assertEqual(self.pilot.handle("GET", "/v1/leads", FORM).status, 405)

    def test_recommendation_cannot_write_or_override_rejection(self):
        self.post()
        self.assertIn("approval", self.pilot.pending()[0]["suggestion"])
        self.assertEqual(self.pilot.deliver("WEB-42"), "blocked")
        self.pilot.review("WEB-42", "reviewer-1", "rejected")
        self.assertEqual(self.post().status, 200)
        self.assertEqual(self.pilot.deliver("WEB-42"), "blocked")
        with self.assertRaises(ValueError):
            self.pilot.review("WEB-42", "reviewer-2", "approved")
        self.assertEqual(self.crm.calls, [])

    def test_unrecognized_reviewer_cannot_approve(self):
        self.post()
        with self.assertRaises(PermissionError):
            self.pilot.review("WEB-42", "unknown", "approved")
        self.assertEqual(self.pilot.deliver("WEB-42"), "blocked")

    def test_successful_replay_has_no_side_effect(self):
        self.approve()
        self.assertEqual(self.pilot.deliver("WEB-42"), "created")
        self.assertEqual(self.post().status, 200)
        self.assertEqual(self.pilot.deliver("WEB-42"), "already_synced")
        self.assertEqual(len(self.crm.calls), 1)

    def test_ambiguous_match_holds_without_an_automatic_retry(self):
        self.approve()
        self.pilot.send = lambda request: Response(300, {"detail": "private data"})
        self.assertEqual(self.pilot.deliver("WEB-42"), "held")
        self.assertEqual(self.post().status, 200)
        row = self.db.execute("SELECT state,attempts,reviewer FROM intake").fetchone()
        self.assertEqual(tuple(row), ("held", 1, "reviewer-1"))

    def test_lost_acknowledgement_reuses_external_id(self):
        def lost_reply(request):
            self.crm(request)
            raise TimeoutError("Simulated lost response")

        self.approve()
        self.pilot.send = lost_reply
        self.assertEqual(self.pilot.deliver("WEB-42"), "held")
        resumed = Pilot(self.db, self.crm)
        self.assertEqual(resumed.deliver("WEB-42"), "updated")
        self.assertEqual(self.crm.calls[0], self.crm.calls[1])
        self.assertEqual(len(self.crm.leads), 1)
        self.assertEqual(resumed.deliver("WEB-42"), "already_synced")

    def test_history_survives_restart_with_no_customer_fields(self):
        self.post()
        self.post()
        self.pilot.review("WEB-42", "reviewer-1", "approved")

        def lose(request):
            self.crm(request)
            raise TimeoutError("private detail")

        self.pilot.send = lose
        self.pilot.deliver("WEB-42")
        resumed = Pilot(self.db, self.crm)
        resumed.deliver("WEB-42")
        trace = resumed.trace("WEB-42")
        self.assertEqual((trace["state"], trace["attempts"]), ("synced", 2))
        self.assertEqual([row["event"] for row in trace["events"]],
                         ["queued", "duplicate", "approved", "patch_started",
                          "reply_missing", "patch_started", "updated"])
        for value in ("private detail", "Sample Works", "Example", "Please send pricing"):
            self.assertNotIn(value, str(trace))

    def test_ambiguous_match_cannot_be_retried_until_reviewed(self):
        self.approve()
        self.pilot.send = lambda request: Response(300, {"private": "sensitive"})
        self.pilot.deliver("WEB-42")
        self.post()
        self.post(company="Another")
        resumed = Pilot(self.db, self.crm)
        self.assertTrue(resumed.trace("WEB-42")["requires_resolution"])
        self.assertEqual(resumed.deliver("WEB-42"), "resolution_required")
        self.assertEqual(self.crm.calls, [])
        self.assertEqual(resumed.trace("WEB-42")["attempts"], 1)
        resumed.resolve_match("WEB-42", "reviewer-2")
        self.assertEqual(self.crm.calls, [])
        self.assertEqual(resumed.deliver("WEB-42"), "created")
        self.assertFalse(resumed.trace("WEB-42")["requires_resolution"])

    def test_unknown_reviewers_and_repeat_resolutions_are_blocked(self):
        self.approve()
        with self.assertRaises(ValueError):
            self.pilot.resolve_match("WEB-42", "reviewer-1")
        self.pilot.send = lambda request: Response(300)
        self.pilot.deliver("WEB-42")
        with self.assertRaises(PermissionError):
            self.pilot.resolve_match("WEB-42", "client")
        self.pilot.resolve_match("WEB-42", "reviewer-2")
        with self.assertRaises(ValueError):
            self.pilot.resolve_match("WEB-42", "reviewer-2")

    def test_failed_event_insert_rolls_back_approval(self):
        self.post()
        self.db.execute("""CREATE TRIGGER fail BEFORE INSERT ON lead_events
                          BEGIN SELECT RAISE(ABORT, 'failed event'); END""")
        with self.assertRaises(sqlite3.IntegrityError):
            self.pilot.review("WEB-42", "reviewer-1", "approved")
        self.assertEqual(self.pilot.trace("WEB-42")["state"], "pending")
        self.assertEqual(self.pilot.deliver("WEB-42"), "blocked")
        self.assertEqual(self.crm.calls, [])

    def test_events_are_isolated_by_form_id(self):
        self.post()
        self.post(source_id="WEB-43")
        self.post(source_id="WEB-43", inquiry="Changed")
        self.assertEqual([row["event"] for row in self.pilot.trace("WEB-42")["events"]], ["queued"])
        self.assertEqual([row["event"] for row in self.pilot.trace("WEB-43")["events"]],
                         ["queued", "conflict"])
        with self.assertRaises(ValueError):
            self.pilot.trace("WEB-44")

    def test_same_company_with_a_new_source_id_is_a_separate_inquiry(self):
        self.post()
        self.post(source_id="WEB-43")
        self.assertEqual(len(self.pilot.pending()), 2)


if __name__ == "__main__":
    unittest.main()
