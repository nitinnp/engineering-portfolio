# Release desk

> **Business decision** · [Try the scenario](https://nitinnp.github.io/engineering-portfolio/#demo-angular-release-planner)
>
> A release manager has to decide whether a change can still ship after a hold. An approval recorded before the hold may cover an earlier set of checks.
>
> **Pilot metric** · Share of previously held changes released without fresh approval.
>
> **Implementation** · [Angular signals](src/main.ts) derive the visible queue from [immutable state transitions](src/workflow.mjs). Editing evidence withdraws approval. On high-risk changes, the [transition tests](test/workflow.test.mjs) also require independent review of the replacement evidence.

This standalone Angular workspace simulates a weekly release review across five fictional changes covering claims intake, commission exports, CRM assignment, document search and policy reminders.

## Run

Use Node.js 22.12+ on the Node 22 line and npm for Angular 20. From this directory, run the following commands.

```sh
npm install
npm test
npm run build
npm start
```

Open [localhost:4200](http://localhost:4200). The production build is under `dist/release-desk/browser`. The app needs no API, account, client data or outside services at runtime. Node's built-in test runner can run the workflow tests before installing Angular.

## Walk through a change

1. Open **Claims intake API**. Its high risk adds an independent review to the three baseline checks.
2. Mark that review complete. The change moves to **Ready**. Approve it and the count updates immediately.
3. Place a hold and release it. Approval is cleared. Returning to **Ready** requires a fresh decision.
4. Filter by **On hold** to see the commission export issue. The filter returns to **All** if an edit moves the current change out of the filtered queue.
5. Use **Reset demo** to restore the original five changes.

Use Tab to navigate, Space to toggle checkboxes and Enter to activate a focused button. A skip link jumps to the review panel. Status is labeled in text and changes are announced to screen readers.

## Design and limits

| File | Responsibility |
| --- | --- |
| [workflow.mjs](src/workflow.mjs) | Synthetic fixtures, risk requirements, filtering and immutable approval transitions |
| [main.ts](src/main.ts) | Angular component, signals, computed metrics and selected change |
| [app.html](src/app.html) | Semantic controls, review states and live announcements |
| [styles.css](src/styles.css) | Responsive layout, focus indicators and typography |
| [workflow.test.mjs](test/workflow.test.mjs) | Rule enforcement, filtering, approval revisions and transition tests |

The data stays in memory. Refreshing restores the fixtures. Checks are simulated acknowledgments. This demo never deploys code. Real approvals would need server-side authorization, independent reviewers, evidence links, persistent audit history and protection against concurrent edits. The unit tests cover decision logic only.

## Replace evidence after approval

On CHG-042 record the independent review, then approve. Uncheck **Regression checks passed**. The panel identifies the invalid revision and lists **Quality → Risk → Release manager**. Quality must restore the tests before Risk can review the new evidence. The release manager then approves that revision. A revision counter and the reason for withdrawal remain visible through the review. Placing a hold instead routes the item to its owner until released.

These are simulated roles. The UI ignores stale row references and the domain rejects an early signoff. A production implementation would also need separate authenticated users and atomic server-side version checks.
