# Two Salesforce integrations without a live org

> **Business decision**
>
> A Salesforce administrator must choose which form identifier can safely match an existing Lead. An ambiguous match risks overwriting the wrong prospect’s details.
>
> **Pilot metric** · Incorrect Lead matches per 1,000 replayed submissions in a sandbox.
>
> **Implementation** · The [REST adapter](adapter.py) limits the Lead PATCH body to two fields and accepts only relative Case pagination URLs matching the configured API version. The [contract tests](test_adapter.py) reject ambiguous Lead matches, repeated page URLs and links to another host.

An injected [transport double](demo.py) simulates successful requests and failures without OAuth tokens, customer records or an active Salesforce org.

## Website inquiry to Lead

Send the same form twice with a stable intake identifier. A PATCH to the Lead external ID resource produces a simulated create followed by an update, leaving one record. The adapter accepts only Company and LastName, and treats an ambiguous match as an error. HTTP 300 raises a distinct `AmbiguousLead` error so the intake pilot can require a reviewer to resolve the match. A real sandbox needs a unique external ID field named Intake_ID__c, compatible field limits, appropriate permissions and the required data for that org. Upsert alone cannot prevent every downstream Flow from running again.

## Case changes to a local reporting table

A service reporting lead needs to know whether a partial sync can be retried without losing case updates. During the pilot, count missing case IDs after replaying an interrupted reporting window.

The query covers a half-open UTC window. Follow the relative query locator until the last page, upsert case rows, then advance the cursor in the same transaction. The sample has two pages. Returning a 503 on the second rolls back the first page and leaves the cursor available for retry. Duplicate locators and unexpected destinations stop the operation.

### Catch a partial success

A successful second HTTP response can still leave a report incomplete. If the provider declares `totalSize`, every declared count must agree and the final row count must match. Each Case ID can appear only once in a window. A repeated ID, an invalid timestamp, a row outside the window or a final page that still carries a locator rolls back every page. The prior cursor survives. If no size is supplied, completeness depends on the provider’s final-page flag.

## Reproduce

Use Python 3.11+ in this directory.

```sh
python3 demo.py
python3 -m unittest -v
```

Expect one lead, two cases and a cursor at midnight UTC on January 2, 2026. See [test_adapter.py](test_adapter.py) for the retry, invalid input and resume paths.

## Production boundaries

This is an offline contract demonstration with a single writer. Its adapter expects an authenticated transport that restricts requests to the intended instance. Validate the version, field metadata and permissions in a sandbox before deploying. Use timeouts and bounded backoff for transient errors. Stage large pages before a short atomic merge to avoid holding a write lock during network I/O. Use an overlap window for late changes and process deletes separately. No live org has been configured or tested.

Salesforce references include [upsert by external ID](https://developer.salesforce.com/docs/platform/api-rest/guide/resources-sobject-upsert-patch.html) and [query pagination](https://developer.salesforce.com/docs/platform/api-rest/guide/resources-query-more-results.html).
