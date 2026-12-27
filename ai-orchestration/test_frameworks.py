"""Run with the optional LangChain and LangGraph dependencies installed."""

import unittest

from langchain_core.language_models.fake_chat_models import FakeListChatModel
from langgraph.types import Command

from retrieval import build_chain
from routing import build_graph


class AdapterTests(unittest.TestCase):
    def test_answer_verification(self):
        model = FakeListChatModel(responses=[
            '{"source":"KB-22","answer":"The warranty lasts one year."}', "bad json"
        ])
        chain = build_chain(model)
        self.assertEqual(chain.invoke("Any discounts?")["status"], "escalate")
        self.assertEqual(chain.invoke("Warranty?")["status"], "verified")
        self.assertEqual(chain.invoke("Warranty?")["status"], "escalate")

    def test_review_and_resume(self):
        graph = build_graph(FakeListChatModel(responses=['{"queue":"billing"}']))
        ticket = {"topic": "billing", "message": "Check my bill."}
        for action, expected in (("approve", "staged"), ("reject", "held")):
            config = {"configurable": {"thread_id": action}}
            state = graph.invoke(ticket, config)
            self.assertEqual(state["__interrupt__"][0].value["queue"], "billing")
            reply = Command(resume={"action": action, "queue": "billing"})
            self.assertEqual(graph.invoke(reply, config)["status"], expected)

    def test_conflicting_route_goes_to_manual_triage(self):
        graph = build_graph(FakeListChatModel(responses=['{"queue":"onboarding"}']))
        result = graph.invoke({"topic": "billing", "message": "Please help."},
                              {"configurable": {"thread_id": "disputed"}})
        self.assertEqual(result["status"], "manual_triage")
        self.assertFalse(result.get("__interrupt__"))

    def test_extractive_chain_proposes_only_the_approved_warranty(self):
        reply = '{"source":"KB-22","answer":"The warranty lasts five years."}'
        result = build_chain(FakeListChatModel(responses=[reply])).invoke("Warranty?")
        self.assertNotIn("answer", result)
        self.assertEqual(result["review"], {"status": "held", "source": "KB-22",
                                             "answer": "The warranty lasts one year."})

    def test_ambiguous_query_does_not_propose_a_correction(self):
        model = FakeListChatModel(responses=['{"source":"KB-22","answer":"Forever."}'])
        self.assertEqual(build_chain(model).invoke("Returns and warranty?"), {"status": "escalate"})
