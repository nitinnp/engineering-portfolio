# Salesforce intake pilot — delivery plan

**Decision for the sponsor**
Should one website inquiry form advance to a limited rollout? The pilot follows synthetic inquiries from submission through Salesforce Lead creation, assignment and exception handling. It ends with a recommendation. Production access and release require separate approval.

## Illustrative sequence

The weekly outline assumes sandbox access, a named sales operations reviewer and an agreed form schema. The delivery lead revisits timing once those dependencies are confirmed.

| Week | Accountable owner | Work and acceptance check |
| --- | --- | --- |
| 1 | Sales operations lead | Agree on required fields, territory rules and exception ownership. Record the expected destination for every test inquiry, including one with a missing state. |
| 2 | Integration engineer | Connect the test form to the sandbox using a unique intake ID. Submit the same inquiry twice and confirm one Lead remains. Inspect Salesforce Flow history for repeated alerts or tasks. |
| 3 | Salesforce administrator | Verify actual queue assignments against the approved examples. Confirm a missing state reaches a named reviewer. Simulate a timeout after a write, retry with the original ID and reconcile each inquiry to its final disposition. |
| 4 | Delivery lead | Rehearse rollback and have an operator resolve a sample exception using the runbook. Present the test evidence, remaining risks and a proceed or hold recommendation to the sponsor. |

## Change control

The delivery lead logs each requested field or routing change with its owner, affected tests, estimated effort and schedule impact. Sales operations approves rule changes. The sponsor approves any increase in scope or budget. The team reruns affected checks before accepting a change.

## Rollback and handover

If a submission disappears, reaches the wrong queue or triggers duplicate outreach, the integration engineer pauses the pilot and restores the prior intake path. The administrator checks affected IDs and downstream actions before any replay. Sales operations confirms reconciliation and authorizes a sandbox restart.

The operator receives the field map, queue owners, test results, open decisions and recovery instructions. The delivery lead records who accepts ongoing support.

## Sample asynchronous update

**Week 3 · Decision needed**
The retry test left one Lead in the sandbox. We are checking whether it also triggered a second task. Sales operations, please confirm who owns inquiries missing a state before the next review. The administrator will rerun the exception case once that owner is confirmed. The rollout recommendation remains on hold.
