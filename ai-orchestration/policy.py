"""Pure decisions shared by the offline examples and the graph adapters."""

from dataclasses import dataclass
import re


@dataclass(frozen=True)
class Article:
    key: str
    keywords: frozenset[str]
    text: str


CATALOG = (
    Article("KB-14", frozenset({"return", "returns"}), "Returns are accepted within 30 days."),
    Article("KB-22", frozenset({"warranty"}), "The warranty lasts one year."),
)
QUEUES = frozenset({"billing", "onboarding"})


def retrieve(question: str) -> Article | None:
    """Use a small curated index. Never choose between conflicting intents."""
    if not isinstance(question, str) or not 1 <= len(question.strip()) <= 500:
        raise ValueError("Supply a question of 1–500 characters.")
    terms = set(re.findall(r"[a-z]+", question.casefold()))
    hits = [article for article in CATALOG if terms & article.keywords]
    return hits[0] if len(hits) == 1 else None


def check_answer(article: Article | None, draft: object) -> dict[str, str]:
    """The model can select an approved excerpt but cannot compose new policy."""
    if article and draft == {"source": article.key, "answer": article.text}:
        return {"status": "verified", "source": article.key, "answer": article.text}
    return {"status": "escalate"}


def check_route(topic: str, proposal: object) -> str | None:
    """Validate model output against the trusted category selected at intake."""
    if isinstance(topic, str) and topic in QUEUES and proposal == {"queue": topic}:
        return topic
    return None


def disposition(queue: str | None, decision: object) -> str:
    """Only an explicit approval of the displayed route can stage a change."""
    if not isinstance(queue, str) or queue not in QUEUES:
        return "manual_triage"
    if decision == {"action": "approve", "queue": queue}:
        return "staged"
    return "held"


def review_answer(article: Article | None, draft: object) -> dict:
    """Offer a trusted correction to a reviewer, never as a verified model answer."""
    result = check_answer(article, draft)
    if result["status"] == "verified" or article is None:
        return result
    if not isinstance(draft, dict) or set(draft) != {"source", "answer"}:
        return result
    if not all(isinstance(value, str) and value.strip() for value in draft.values()):
        return result
    # The untrusted model can identify the mismatch but cannot supply a repair.
    return {
        **result,
        "mismatches": [field for field, expected in
                       (("source", article.key), ("answer", article.text))
                       if draft[field] != expected],
        "review": {"source": article.key, "answer": article.text, "status": "held"},
    }


def decide_correction(question: str, result: dict, decision: object) -> dict:
    """Re-read policy and bind the simulated human decision to this exact excerpt."""
    article = retrieve(question)
    if article is not None and isinstance(result, dict):
        expected = {"source": article.key, "answer": article.text}
        if (result.get("status") == "escalate"
                and result.get("review") == {**expected, "status": "held"}
                and decision == {"action": "approve", **expected}):
            return {"status": "staged", **expected}
    return {"status": "held"}


if __name__ == "__main__":
    question = "How long is my warranty?"
    issue = review_answer(retrieve(question),
                          {"source": "KB-22", "answer": "The warranty lasts five years."})
    print(issue)
    print(decide_correction(question, issue, None))
    print(decide_correction(question, issue, {
        "action": "approve", "source": "KB-22", "answer": "The warranty lasts one year."
    }))
