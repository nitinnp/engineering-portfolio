# n8n · Review incoming website inquiries

> **Business decision**
>
> A marketing operations manager needs to separate genuine inquiries from conflicting submissions before assigning review work. Duplicate form deliveries consume reviewer time.
>
> **Pilot metric** · Repeated form IDs reaching a reviewer more than once per batch.
>
> **Implementation** · The [n8n Code node](workflow.json) validates a submission before reserving its ID in a JavaScript Map. The [workflow tests](workflow.test.mjs) send a malformed form followed by a corrected copy and verify that the valid copy still reaches review.

Import [workflow.json](workflow.json) into a compatible n8n instance and choose **Execute workflow**. Leave it inactive. The manual trigger creates five synthetic submissions with no credentials or outgoing calls.

Inspect the two final nodes.

| Output | Expected items | What to check |
| --- | ---: | --- |
| Inspect review queue | 2 | WEB-42 needs conflict resolution. WEB-43 needs clarification. Both await a person. |
| Inspect exceptions | 3 | One normalized replay, one conflicting submission and one missing last name. |

The first valid submission for a form ID stays in the review queue. The reviewer sees its `replay_count` and `conflict_count`. A changed copy in the same batch changes the first row’s `review_action` from `inspect` to `resolve_conflict` and replaces the sales hint. A later exact replay cannot undo that hold. Invalid forms reserve no IDs. To try a correction, append another copy of WEB-44 with a last name. It reaches review once while the original stays in exceptions. Keyword hints are deterministic. Both branches end without approving a lead or contacting a CRM.

The workflow remembers IDs only within one execution. The [Python pilot](../README.md) demonstrates SQLite deduplication, an explicit reviewer decision and recovery after a simulated Salesforce timeout. These examples run independently.

## Verify offline

Run `node --test workflow.test.mjs` with Node.js 18.14 or newer. The tests execute the two exported Code node scripts with sample n8n inputs and check item links, the IF condition and both branch connections. They do not start n8n or verify import compatibility with a particular release.
