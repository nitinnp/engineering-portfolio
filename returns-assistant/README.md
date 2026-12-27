# Returns assistant

> **Business decision** · [Try the scenario](https://nitinnp.github.io/engineering-portfolio/returns/)
>
> Which return requests can an e-commerce support manager leave to self-service? A missed policy check or an assumed confirmation can start an unwanted return.
>
> **Pilot metric** · Share of audited cases with both valid eligibility and explicit customer confirmation.
>
> **Implementation** · The [Python workflow](workflow.py) classifies intent outside the SQLite write transaction, then rechecks the latest turn under lock. A [concurrency test](test_assistant.py) cancels the chat during simulated inference and verifies that the late reply cannot override cancellation.

A customer asks to return headphones. The assistant checks the order, explains the window and waits for an explicit decision. If the customer loses the confirmation and retries, the same receipt comes back. The sample opens **one SQLite case** and never issues a refund.

## Try the conversation

Use Python 3.11+ in this directory. The default replay mode uses keyword rules, synthetic orders and the Python standard library. It needs no model, account or network connection.

```sh
python3 -B assistant.py demo
python3 -B -m unittest -v test_assistant
```

The walkthrough uses an in-memory database. For a persistent conversation, run `python3 -B assistant.py serve` and open [the local chat](http://127.0.0.1:8765/). The standalone browser preview uses its own simulation. Only the local Python service or terminal can use SQLite and the optional model.

| Customer message | Expected result |
| --- | --- |
| I need to return a purchase | Ask for the order ID |
| ORD-1042 | Headphones delivered 12 days ago qualify for the 30-day window |
| CONFIRM RETURN | Open RET-1042 and record the decision |
| CONFIRM RETURN | Replay the receipt with the same case ID |

Start a new conversation and try `ORD-1088`. The keyboard was delivered 45 days ago. The assistant escalates the request without creating a case. `CANCEL` closes a pending conversation. `AGENT` flags it for manual review. No person is contacted.

## Pick up a late return

A confirmed receipt shows the order, item, age and policy alongside the case ID. For the late keyboard, the browser replay shows a separate review card. Choose **Simulate staff pickup** to assign it to a sample agent within that tab. This never opens a return.

In Python, an escalation and the turn that triggered it commit together in SQLite. The local operator can inspect the queue and take ownership. To try that in a fresh demo database, run the following commands from this folder.

```sh
printf 'ORD-1088\nEXIT\n' | python3 -B assistant.py chat --session late
python3 -B assistant.py reviews
python3 -B assistant.py claim --review 1 --agent agent-1
```

Use the review number from the queue if a previous run already created reviews. Only one agent can claim a review. An assigned review retains its original policy evidence and cannot authorize a return. The chat API has no operator endpoint. Agent names are simulated, unauthenticated identities for a local demonstration.

## Run with a local language model

With Ollama running on this computer and the local `qwen2.5:3b` model already installed, start the service in model mode.

```sh
python3 -B assistant.py serve --mode ollama
```

Try a free-text request such as “Can I send my purchase back?” [The adapter](intents.py) sends that message to the loopback Ollama chat endpoint at port 11434 and requests a single JSON intent. Only `return`, `policy`, `human` and `unknown` are allowed. Output with extra fields, a malformed response or an unavailable model triggers manual review. There is no automatic model download or cloud fallback.

Bare order IDs and exact commands bypass classification. The model has no tool access, database handle or authority to grant approval. The HTTP adapter tests use a model double. Running against a locally installed model is a separate integration check.

## Inspect a persisted case

The terminal and server use `returns.sqlite3` by default. Use `--db` to select another database. Resume the same session by reusing its ID, or choose a new one for a different conversation.

```sh
python3 -B assistant.py chat --session example
python3 -B assistant.py audit --session example
```

Type `EXIT` to leave terminal chat. The audit command lists turn IDs, UTC timestamps, states, event codes and receipt IDs. It omits customer message text.

## HTTP contract

`GET /mode` identifies the configured classifier. `POST /chat` accepts JSON with a session ID, message and optional request ID. Identifiers allow 1–64 ASCII letters, digits, hyphens or underscores. Messages are limited to 500 characters and request bodies to 4 KiB.

```json
{"session_id":"example","request_id":"turn-1","message":"Please return ORD-1042"}
```

Send `CONFIRM RETURN` with a new request ID in the same session. A successful response includes `state`, `reply`, `events`, `mode`, `order_id`, `item`, `days_since_delivery`, `policy_days`, `policy_version` and `case_id`. Only the opened state includes a non-null receipt ID. New escalations include a separate integer `review_id`. Replaying a closed conversation returns the same reference.

- Repeat a request ID and message to get the original response. Changing the message under that ID returns HTTP 409. A concurrent session change also returns 409.
- Missing or invalid fields return HTTP 400. Oversized bodies return 413, unsupported content types return 415 and unavailable storage returns 503.
- Sessions ending in `opened`, `cancelled` or `escalated` stay closed. A fresh conversation needs a new session ID.

## Why a retry is safe

The demo reads [the synthetic policy](policy.json) against a fixed June 30, 2026 clock. Delivery day is day zero and day 30 is eligible. Confirmation must be a separate message matching `CONFIRM RETURN` after trimming and ignoring ASCII case. The offer binds the item, order, delivery date, age and policy version. Changes invalidate the offer before any insert.

SQLite enforces one case per order across sessions. The receipt and turn log commit in one transaction. A failed log write rolls the case back. A request fingerprint allows exact retries without storing the raw customer message.

[The tests](test_assistant.py) cover expiry boundaries, changed offers, conflicting retries, duplicate sessions, malformed JSON, injected approvals, transaction rollback and persisted receipts. HTTP tests exercise the handler using in-memory request streams.

For the companion browser tests, run `node --test chat.test.cjs` with Node.js 18.14 or newer. They exercise the conversation using a lightweight DOM double and mock the loopback service.

## Scope

Use only the fictional sample orders. Session IDs keep the conversation together. They do not authenticate the customer. The loopback server is a development tool. Production use would require verified order ownership, access controls, retention limits, a managed review queue with verified staff identities and separate authorization for any fulfillment or refund action.
