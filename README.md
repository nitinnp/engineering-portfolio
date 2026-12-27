# Nitin Puthalath · Engineering portfolio

I help teams connect enterprise systems, automate manual work and decide when AI should defer to a person. My experience spans insurance platforms, technical delivery and distributed engineering teams.

I have 3+ years of hands-on commercial React Native and TypeScript experience. My background includes React Native development at AIG and work on a broker banking platform with a mobile front end.

**[Explore the interactive portfolio](https://nitinnp.github.io/engineering-portfolio/)** · [Try the returns chatbot](https://nitinnp.github.io/engineering-portfolio/returns/) · [Try mobile](https://nitinnp.github.io/engineering-portfolio/mobile/) · [Try React](https://nitinnp.github.io/engineering-portfolio/react/) · [Try Angular](https://nitinnp.github.io/engineering-portfolio/angular/)

**[Discuss a project on Contra](https://contra.com/nitin_puthalath_nmi4gfe8/about)** · [Architecture decisions](ARCHITECTURE.md) · [Run the checks](#run-the-checks) · [Build results](https://github.com/nitinnp/engineering-portfolio/actions)

## Run a decision from start to finish

All 20 projects have a guided example. Run the example to see its decision history. Step back to the point where something changed and try another choice. The browser simulations run on synthetic inputs without contacting external services. Each project includes its own implementation and tests. The shared browser tests also check the examples against selected implementations or fixture results.

## Video walkthroughs

[Watch the collection](https://nitinnp.github.io/engineering-portfolio/#demos) or choose a scenario below. The silent videos illustrate test results with sample data. Each source folder includes instructions for reproducing the example.

| Watch a demo | Implementation | Scenario |
| --- | --- | --- |
| [From chat to a return case](https://nitinnp.github.io/engineering-portfolio/#demo-returns-assistant) | [Python · SQLite · Ollama option](returns-assistant/) | Check the order and policy, confirm once, and route late requests to review. |
| [Two submissions, one Salesforce lead](https://nitinnp.github.io/engineering-portfolio/#demo-lead-intake-pilot) | [Salesforce · Python](lead-intake-pilot/) | One review and two writes leave a single simulated lead. |
| [One appointment after a lost confirmation](https://nitinnp.github.io/engineering-portfolio/#demo-mobile-booking) | [React Native · TypeScript](mobile-booking/) | Confirm the original visit with a status read after losing the booking reply. |
| [A human checkpoint for AI support](https://nitinnp.github.io/engineering-portfolio/#demo-ai-orchestration) | [LangChain · LangGraph](ai-orchestration/) | Check a five-year warranty promise against a one-year policy and approve the correction. |
| [Two errors hidden in a balanced statement](https://nitinnp.github.io/engineering-portfolio/#demo-spring-commissions) | [Spring Boot · Java](spring-commissions/) | Find offsetting $1 errors in a broker’s $100 commission statement. |
| [From ten rows to a $110.01 settlement](https://nitinnp.github.io/engineering-portfolio/#demo-databricks-commissions) | [Databricks · PySpark](databricks-commissions/) | Keep three movements, explain seven exceptions and trace the net amount by broker. |
| [When to pause a model rollout](https://nitinnp.github.io/engineering-portfolio/#demo-mlops-delivery) | [Machine learning · MLOps](mlops-delivery/) | Compare missed escalations, then check how a shift in incoming tickets affects reviewers. |
| [When a release needs a fresh approval](https://nitinnp.github.io/engineering-portfolio/#demo-angular-release-planner) | [Angular · TypeScript](angular-release-planner/) | Check a high-risk release, approve it, then change the evidence and revisit the decision. |
| [Document access that expires on time](https://nitinnp.github.io/engineering-portfolio/#demo-evm-grants) | [Solidity · Local EVM](evm-grants/) | Grant, revoke and expire permissions with a smart contract on a local blockchain. |
| [The wrong answer with the right citation](https://nitinnp.github.io/engineering-portfolio/#demo-answer-quality) | [AI evaluation · Python](answer-quality/) | Check why 13 passing checks out of 15 leave two replies that need attention. |
| [Which team gets the lead?](https://nitinnp.github.io/engineering-portfolio/#demo-lead-routing) | [CRM automation · Python](lead-routing/) | Reorder competing territory rules and inspect the effect on the assigned queue. |
| [What the net balance hides](https://nitinnp.github.io/engineering-portfolio/#demo-invoice-reconciliation) | [Reconciliation · Python](invoice-reconciliation/) | Separate a $30 credit from $1,410 due and match split payments to invoices. |
| [Five notifications, three payments](https://nitinnp.github.io/engineering-portfolio/#demo-webhook-retries) | [APIs · SQLite](webhook-retries/) | Replay a batch of payment events. The sample ledger stays at $265. |

## Featured build · From a web inquiry to Salesforce

A sales team needs one lead even if the form is submitted twice or the CRM times out after a write. [Trace the intake pilot](lead-intake-pilot/), inspect the human review step and see how retrying the same external ID recovers the record. [Read the delivery plan](DELIVERY.md) for acceptance criteria, ownership and rollback.

## Start with a decision

**Would you release a support assistant that passed 13 of 15 checks?** Only three of the five sample replies passed every check. One cited the right document and doubled the return window. Another gave the right answer without a source.

[Read the evaluator](answer-quality/evaluate.py) · [Inspect the failed cases](answer-quality/results.json) · [Review the operator interface](react-operations/)

[![Support answer review with a wrong return window and missing warranty citation](visuals/03-answer-quality.png)](answer-quality/)

## Choose a problem

| Business need | Implementation | What to inspect |
| --- | --- | --- |
| Recover a mobile booking | [React Native and TypeScript](mobile-booking/) | Retry a lost response without reserving a second appointment. |
| Sort web inquiries | [n8n workflow](lead-intake-pilot/n8n/) | Trace two valid submissions and three exceptions through separate branches. |
| Verify an AI answer before it reaches support | [LangChain retrieval](ai-orchestration/retrieval.py) | Compare the generated answer and its citation with an approved excerpt. |
| Keep a person in control of CRM changes | [LangGraph orchestration](ai-orchestration/routing.py) | Pause for a decision, resume on the same thread and hold unapproved changes. |
| Predict escalating support cases | [Machine learning](mlops-delivery/train.py) | Train logistic regression and compare missed cases on a chronological holdout. |
| Decide when to pause model releases | [MLOps monitoring](mlops-delivery/monitor.py) | Compare a stable batch with a shifted one and inspect the rollback plan. |
| Review flagged support replies | [React operations console](react-operations/) | Examine how reviewers work through exceptions. |
| Coordinate a release across teams | [Angular release planner](angular-release-planner/) | A high-risk change needs independent review. Editing the evidence revokes approval. |
| Identify offsetting payment errors | [Spring Boot and OpenAPI](spring-commissions/) | The totals agree, yet two rows need review. Inspect the controller, rules and HTTP tests. |
| Process a broker settlement file | [Databricks and PySpark](databricks-commissions/) | Trace ten records through validation to two broker totals in Delta Lake. |
| Protect claims intake against duplicate requests | [Java REST API](java-claims-api/) | Compare an identical retry with a conflicting submission. |
| Prevent duplicate payment postings | [Python and SQLite](webhook-retries/) | Five deliveries yield three payments worth $265. [View the ledger](visuals/01-webhooks.png). |
| Reconcile a wallet activity feed | [ERC-20 transfer ledger](crypto-ledger/) | Track token amounts in integer units and handle repeated events. |
| Manage on-chain access grants | [Solidity registry](evm-grants/) | Exercise grants, expiry and revocation on an ephemeral EVM. |
| Respect blockchain access revocations | [Node.js access control](blockchain-access/) | Simulate finalized events and check permission before returning off-chain content. |
| Explain which campaign gets credit | [SQL attribution](marketing-attribution/) | Trace a $220 shift between search and email when the attribution rule changes. |
| Integrate web leads with Salesforce | [REST upsert](salesforce-integration/adapter.py) | Replay a form submission against the same external ID and inspect the outgoing fields. |
| Sync Salesforce cases for reporting | [SOQL pagination](salesforce-integration/) | Fail the second page, roll back the first and retry with the same cursor. |
| Preview a territory change | [CRM routing](lead-routing/) | Trace competing Salesforce-style rules and [review a missing location](visuals/04-lead-routing.png). |
| Separate short payments from excess receipts | [Invoice reconciliation](invoice-reconciliation/) | Reconcile split receipts and [inspect the three exceptions](visuals/02-reconciliation.png). |
| Catch support answer regressions | [Python evaluation](answer-quality/) | See why a field-level score can hide a failed customer response. |

## Run the checks

Start with Python 3.11 or newer. The following commands run without credentials or third-party packages.

```sh
python3 answer-quality/evaluate.py
python3 verify.py
```

The verifier reports the suites it actually runs. Each project README explains local setup, how to change the inputs and the limits of the example. See [verification notes](VERIFICATION.md) for additional framework checks and their status.

## How I start an engagement

Bring a workflow, its owner and one expensive failure. I can map the request and response contract, build a small working example and agree on acceptance tests with your team. For an existing system, I start by reproducing the failure with redacted inputs and defining a rollback path.

These demos use synthetic data. The metrics reflect the included test cases. No employer code, paid client records, real wallet activity or live payment processing is included.
