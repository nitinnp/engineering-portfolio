# Architecture decisions

This collection contains independent examples. A team can inspect one failure mode without deploying an entire platform. A shared mental model connects the projects.

```mermaid
flowchart LR
  A[Input adapter] --> B[Validate contract]
  B --> C[Domain decision]
  C --> D[Result or review]
  D --> E[Report or staged change]
```

## Keep policy independent of infrastructure

**Context.** A change in model provider or rendering library should leave business rules testable.  
**Choice.** Plain functions hold the AI checks, release transitions and model policy. Framework adapters translate inputs and render the outcome. A small script can call these functions without a dependency injection container.  
**Trade-off.** Isolated tests do not cover framework wiring. Run adapter tests and build each interface separately.

## Distinguish a retry from a new business event

**Context.** A payment provider can send a new notification ID for an existing payment.  
**Choice.** Use unique delivery and payment IDs inside a SQLite write transaction. A conflicting payload remains visible for review. In the Java intake example the reference identifies the submission for the lifetime of one process.  
**Trade-off.** The local ledger assumes one merchant. A deployed version would scope keys to the tenant, authenticate the sender and coordinate writes with an outbox before notifying downstream consumers. A single process lock cannot protect multiple replicas.

## Separate a suggestion from permission to act

**Context.** An assistant can produce a plausible but unsupported reply or route.  
**Choice.** The LangChain example checks exact approved text and source. The LangGraph example branches on the intake category, pauses for a queue-specific approval and stages the result. Re-entering the approval node has no external effect.  
**Trade-off.** Exact matching rejects useful paraphrases. In-memory checkpoints are temporary. Production requires access control on each thread, versioned proposals and an authenticated audit trail.

## Measure a model against an alternative

**Context.** Accuracy alone can hide missed escalations.  
**Choice.** Compare the model against a simple wait rule on later records, check recall and probability error, then monitor input and prediction changes. A drift alert sends the release to review.  
**Trade-off.** Synthetic data cannot establish performance on real traffic. Check labels and business impact before reverting or retraining. Protect a separate future validation set when tuning the model.

## Keep authorization at the resource boundary

A blockchain event log can inform the decision to serve an off-chain file. Every read must still check the current permission and local visibility. A previously disclosed public content identifier cannot be withdrawn by hiding a link. Private delivery requires an appropriate storage and access-control design.

## Before a real rollout

- Agree on ownership, acceptable loss, latency and the metrics that will stop a rollout.
- Record the data contract, retention period and who can approve or replay a change.
- Test duplicate, delayed, malformed and conflicting inputs and exercise recovery after interruption.
- Instrument request IDs, decision reasons, queue age and error rates without copying private payloads into logs.
- Roll out gradually, compare against the old behavior and rehearse rollback with an operator.
