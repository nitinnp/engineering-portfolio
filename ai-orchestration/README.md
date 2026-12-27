# AI workflows with a verification step

> **Business decision** · [Try the scenario](https://nitinnp.github.io/engineering-portfolio/#demo-ai-orchestration)
>
> A support operations lead needs to decide when a proposed queue change can go to a reviewer. A confident but incorrect suggestion can delay an urgent ticket.
>
> **Pilot metric** · Share of approved assignments that require a second transfer for incorrect routing.
>
> **Implementation** · A [LangGraph interrupt](routing.py) saves the proposed queue in the current thread. On resume, [the routing policy](policy.py) compares the reviewer’s decision with that queue. The [policy tests](test_policy.py) show why approval for another queue leaves the change on hold.

Two runnable integration examples use LangChain Core and LangGraph. A deterministic model double keeps the demonstrations repeatable and avoids sending any messages to a provider. All inputs are fictional.

## A support answer a reviewer can trace

A knowledge manager deciding which replies can bypass manual review risks publishing an unsupported warranty promise. Audit the share of accepted answers that contradict the cited article.

[retrieval.py](retrieval.py) uses a LangChain runnable to look up an article, format a prompt, invoke an injected chat model and parse its JSON. [policy.py](policy.py) compares both fields with the selected article. An unknown or ambiguous question bypasses generation. A changed warranty period is rejected even if the model cites the right document.

This narrow extractive design can check fidelity to an article. It cannot prove a keyword matched the customer's intent. For a larger corpus, evaluate retrieval coverage separately, keep document versions with the trace and review ambiguous replies.

## A proposed CRM change that can wait

The graph compares a suggested queue with the intake category and requests review only on agreement. The included script simulates approval.

```mermaid
flowchart TD
  A[Classify ticket] --> B{Matches intake?}
  B -->|No| C[Manual triage]
  B -->|Yes| D[Pause for review]
  D -->|Approved for this queue| E[Stage change]
  D -->|Any other decision| F[Hold]
```

The graph never writes to a CRM. The in-memory checkpoint lasts one process. A production adapter needs authenticated reviewers, authorization on each thread, durable state, a decision bound to a proposal version, replay protection and an idempotent outbox for external writes. Review runs again on resume, so the interrupt node does no work before pausing.

## Run from this directory

Python 3.11 or 3.12 is recommended. Use a clean virtual environment. The first command checks the independent policy without any packages.

```sh
python3 -m unittest -v test_policy
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python -m unittest -v test_frameworks
python retrieval.py
python routing.py
```

Expected support outcomes are verified, escalated and escalated. The graph prints the review request and then the staged status. In [test_frameworks.py](test_frameworks.py), change the proposed queue to exercise the disagreement path. Replace the injected test double with a configured LangChain chat model only after validating provider-specific errors and data handling. No model accuracy or live provider integration is claimed.

## Review a corrected warranty reply

Run `python3 -B policy.py` offline. A draft promises five years under KB-22. The verifier flags the answer and shows staff the one-year excerpt in a separate held draft. A missing decision keeps the draft on hold. To stage it, a reviewer must approve both the source and exact wording. The code checks the current article again before staging. Unknown topics and malformed model output have no proposed correction.

The LangChain example calls the same review function. The queue decision is a separate action. Neither action sends a reply. The demo assumes trusted staff input and does not provide authentication or a persistent approval history.
