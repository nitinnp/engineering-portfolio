import unittest

from policy import check_answer, check_route, decide_correction, disposition, retrieve, review_answer


class DecisionTests(unittest.TestCase):
    def test_verbatim_reply(self):
        article = retrieve("Can I RETURN a part?")
        answer = check_answer(article, {"source": "KB-14", "answer": article.text})
        self.assertEqual(answer["status"], "verified")

    def test_ambiguous_or_unknown_question(self):
        for question in ("Warranty and returns?", "Can I collect points?"):
            self.assertIsNone(retrieve(question))

    def test_bounds(self):
        for question in (" ", "X" * 501, None):
            with self.assertRaises(ValueError):
                retrieve(question)

    def test_wrong_source_or_wrong_value(self):
        article = retrieve("Warranty?")
        for draft in ({"source": "KB-14", "answer": article.text},
                      {"source": "KB-22", "answer": "Forever."}, None):
            self.assertEqual(check_answer(article, draft), {"status": "escalate"})

    def test_route_must_agree_with_intake(self):
        self.assertEqual(check_route("billing", {"queue": "billing"}), "billing")
        self.assertIsNone(check_route("billing", {"queue": "onboarding"}))
        self.assertIsNone(check_route("admin", {"queue": "admin"}))
        self.assertIsNone(check_route("billing", {"queue": "billing", "send": True}))

    def test_unstructured_intake_never_authorizes_a_queue(self):
        for topic in ([], {}, None, 42):
            self.assertIsNone(check_route(topic, {"queue": "billing"}))
            self.assertEqual(disposition(topic, None), "manual_triage")

    def test_approval_bound_to_queue(self):
        approval = {"action": "approve", "queue": "billing"}
        self.assertEqual(disposition("billing", approval), "staged")
        self.assertEqual(disposition("onboarding", approval), "held")
        self.assertEqual(disposition(None, approval), "manual_triage")

    def test_malformed_or_rejected_approval(self):
        for reply in (None, True, "approve", {"action": "reject", "queue": "billing"}):
            self.assertEqual(disposition("billing", reply), "held")


class CorrectionTests(unittest.TestCase):
    def setUp(self):
        self.question = "How long is my warranty?"
        self.issue = review_answer(retrieve(self.question),
                                   {"source": "KB-22", "answer": "Five years."})
        self.approval = {"action": "approve", "source": "KB-22",
                         "answer": "The warranty lasts one year."}

    def test_mismatch_shows_only_the_trusted_excerpt_to_staff(self):
        self.assertEqual(self.issue, {"status": "escalate", "mismatches": ["answer"],
                                      "review": {"status": "held", "source": "KB-22",
                                                 "answer": "The warranty lasts one year."}})
        self.assertEqual(decide_correction(self.question, self.issue, None), {"status": "held"})
        self.assertEqual(decide_correction(self.question, None, self.approval), {"status": "held"})

    def test_unknown_intent_and_malformed_output_cannot_suggest_repairs(self):
        self.assertEqual(review_answer(None, self.approval), {"status": "escalate"})
        for draft in (None, {"source": "KB-22", "answer": 5}, self.approval):
            self.assertEqual(review_answer(retrieve(self.question), draft), {"status": "escalate"})

    def test_wrong_citation_is_identified_separately(self):
        result = review_answer(retrieve(self.question),
                               {"source": "KB-14", "answer": self.approval["answer"]})
        self.assertEqual(result["mismatches"], ["source"])
        self.assertEqual(result["review"]["source"], "KB-22")

    def test_human_can_stage_exact_repair_without_changing_original(self):
        result = decide_correction(self.question, self.issue, self.approval)
        self.assertEqual(result, {"status": "staged", "source": "KB-22",
                                  "answer": self.approval["answer"]})
        self.assertEqual(self.issue["review"]["status"], "held")

    def test_repurposed_approval_cannot_stage_a_different_reply(self):
        for question, patch in (("Returns?", {}), ("Warranty?", {"answer": "Five years."}),
                                ("Warranty?", {"action": "reject"}), ("Warranty?", {"queue": "billing"})):
            self.assertEqual(decide_correction(question, self.issue, {**self.approval, **patch}),
                             {"status": "held"})

    def test_modified_review_cannot_stage_even_if_decision_matches_it(self):
        self.issue["review"]["answer"] = "Five years."
        approval = {**self.approval, "answer": "Five years."}
        self.assertEqual(decide_correction(self.question, self.issue, approval), {"status": "held"})
