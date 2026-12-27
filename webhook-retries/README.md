# Payment webhook retries

> **Business decision** · [Try the scenario](https://nitinnp.github.io/engineering-portfolio/#demo-webhook-retries)
>
> A payments operations lead must decide whether a new notification represents new money. Posting the same payment twice overstates the cash ledger even when event IDs differ.
>
> **Pilot metric** · Duplicate ledger postings per 10,000 distinct payments.
>
> **Implementation** · The [SQLite ledger](ledger.py) starts a write transaction with `BEGIN IMMEDIATE` before checking either ID. A [concurrency test](test_ledger.py) submits the same payment from two workers and verifies one posting and one skipped delivery.

Five synthetic notifications describe three payments worth **$265**. One notification repeats an event ID. Another uses a new event ID for a payment already posted. The ledger skips both without changing the balance.

## Run and verify

Use Python 3.10+ in this folder. Only the standard library is needed.

```sh
python3 ledger.py events.json
python3 -m unittest -v
```

Compare the first command's JSON with [expected.json](expected.json). The default ledger lives in memory for one run. To test durable retries, run the following twice using a fresh database filename.

```sh
python3 ledger.py events.json --db demo.sqlite
```

The second run skips all five deliveries. The ledger still contains 26,500 cents. The report lists decisions for this batch and the cumulative balance for the entire database.

Each delivery shows its actual change and the running balance. The first run moves from $0 to $125, $125, $209, $209 and $265. Replaying the entire file opens at $265, posts zero cents and stays at $265 after every delivery. Before commit, the code independently compares opening cash plus new postings with the stored ledger. A mismatch rolls back the batch.

## Design decisions

- The event ID identifies a notification. The payment ID identifies the economic event. Separate primary keys protect both.
- A malformed row rolls back the batch. A conflicting ID or amount produces a review decision and leaves the original payment intact.
- All amounts are positive integer US cents. The sample assumes one merchant and one final payment per payment ID. Refunds, adjustments and partial captures need their own rules.

This is a local ingestion simulation. A deployed service would also authenticate incoming requests, isolate merchant IDs, persist review cases, and acknowledge a webhook only after commit. External effects such as email require separate retry protection.
