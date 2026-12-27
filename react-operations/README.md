# AI answer review

> **Business decision**
>
> A support team lead must decide which flagged answers need a specialist. Reviewing citation gaps alongside incorrect policy advice can leave urgent corrections waiting.
>
> **Pilot metric** · Median time from a factual error being flagged to a reviewer’s decision.
>
> **Implementation** · The [review logic](review.js) stores the current decision by reply ID and derives counts from that map. The [React tests](test.js) repeat a decision, escalate and reopen the same reply, then check that it occupies just one queue.

A local React dashboard for reviewing five synthetic customer-support replies. **13 of 15 field checks pass, yet only three of five answers pass every check.** The queue makes the two remaining problems visible and keeps reviewer decisions separate from the original scores.

## Run locally

Use Node.js 18 or later, npm and a static file server. From this folder run the following commands.

```sh
npm ci --ignore-scripts
npm test
npm run build
python3 -m http.server 8765 --bind 127.0.0.1 --directory dist
```

Open [the dashboard](http://127.0.0.1:8765/). The build copies the pinned React and React DOM browser bundles and their licenses from npm into the generated dist folder. The running app needs no external network, account, API key or model. Use an HTTP server so the browser can load JavaScript modules.

## Try a review

1. Choose **Answer** under Issue. The return period is 60 days in the mock reply and 30 days in the reference. Choose **Escalate**.
2. Change Issue to **Source**. The warranty period is correct, but the reply omits DOC-3. Choose **Mark reviewed**.
3. Select **All** issues and **Pending** status. Three replies remain. Inspect Cancellation to see why the original answer correctly handed off an unknown question.
4. Select **Escalated** to reopen the returns case, or choose **Reset demo** to clear all filters and decisions.

## Design and scope

- The five examples mirror the companion Python answer-quality demo. The JavaScript fixture lists problem cases first and runs independently.
- Each answer has three checks. The reply text and document identifier must match exactly. When a reference document is absent, the model should hand off the question.
- A model's handoff and the reviewer's escalation are separate actions. A review can close a task while its original score stays unchanged.
- The metrics describe the entire batch. The list reflects the team, issue and status filters. An empty list offers a way to clear the filters without losing decisions.
- Review state lives in memory for this tab. Refreshing clears it. A shared queue would need authenticated access, saved decisions, version checks and an audit log.

[review.js](review.js) contains the evaluation and decision rules. [app.js](app.js) renders the queue, comparison and actions. Tests cover exact checks, invalid states, combined filters, repeated decisions, and the initial server-rendered React view.

## Assign a specialist

Open Returns and change **Assigned team** from Support to Policy. Four pending items remain with Support and one moves to Policy. Select the Policy team filter, escalate the item, then reopen it. Only the pending counts change. The original **13 of 15** score stays fixed.

A transfer to a different team puts the same item back in Pending so its new owner can make a fresh decision. Selecting the current team leaves a decision intact. The transfer clears the team and status filters to keep the moved item in view. Reset restores all five replies to Support. The team filters organize local work and confer no access rights.
