# Which campaign gets credit for a sale?

> **Business decision**
>
> A growth director is weighing a budget shift from paid search to email. Changing which visit gets credit can reverse the apparent winner without changing the sales total.
>
> **Pilot metric** · Share of net revenue reassigned to another campaign when the attribution rule changes.
>
> **Implementation** · The [SQLite query](attribute.sql) ranks visits with `ROW_NUMBER()` partitioned by order. Keeping the time window in the left join preserves orders with no qualifying visit. The [attribution tests](test_report.py) check exact window boundaries and tied timestamps.

One visitor clicks a search ad, returns through a newsletter, then goes straight to checkout. Which campaign should receive the sale? This Python and SQLite demo compares first and last tagged visits and exposes the evidence behind each assignment.

**Six synthetic orders generated $645 after refunds.** The sample assigns $400 to campaigns and leaves $245 unassigned. A manager can see how much of the result depends on the attribution rule before moving ad spend.

| Campaign | Reported spend | First tagged revenue | Last tagged revenue | Last tagged ROAS |
| --- | ---: | ---: | ---: | ---: |
| Spring search | $60 | $400 | $180 | 3.00× |
| Renewal email | $20 | $0 | $220 | 11.00× |
| Display retargeting | $30 | $0 | $0 | 0.00× |
| Community launch | Unknown | $0 | $0 | Undefined |

Order O01 explains the $220 shift. Its $240 sale includes a $20 refund. Search introduced the visitor and email brought them back. The later checkout carried no tags. Both models count that order once. The email result depends on one sale, so a budget decision would need more evidence.

## Run locally

Use Python 3.10+ with SQLite 3.25+ in this directory. The database runs in memory. No packages, tracking pixels, API keys or external calls are needed.

```sh
python3 report.py
python3 report.py --model first
python3 report.py --model compare
python3 -m unittest -v
```

The default command reproduces [results.json](results.json). Each row of the audit links an order to a visit or shows that none qualified. To try another attribution window, copy [fixture.json](fixture.json), adjust `lookback_days` and run `python3 report.py revised.json --model last`.

Use `--model compare` to see both campaign tables and the exact orders whose net revenue changes hands. In this example, O01 moves $220 from visit V01 to V02, or **34.11% of all $645 in net revenue**. A one-day window removes the shift. The report counts each reassigned sale once, including opposing changes that cancel at the campaign level. A repeated visit to the same campaign and a fully refunded sale move no money. The percentage is `null` when net sales are zero.

## How the report works

1. [Python](report.py) parses URL query parameters, normalizes case and whitespace and rejects repeated UTM keys. Input uses fictional visitor IDs, UTC timestamps with second precision and integer USD cents.
2. [The schema](schema.sql) rejects duplicate records, over-refunds and negative spend. It indexes visit history by visitor and timestamp.
3. A complete source, medium and campaign take priority. Among complete visits in the window, the selected rule chooses the earliest or latest. Equal timestamps use ascending visit ID.
4. [The campaign query](campaigns.sql) sums revenue before joining costs. It keeps campaigns without orders and orders without reported spend. Return on ad spend is net revenue divided by reported spend, rounded to two decimals. Missing or zero spend yields JSON null.
5. The program checks that every order has one decision and that campaign revenue plus unassigned revenue equals total sales after refunds.

## Where the unassigned money went

| Reason | Example | Net revenue | Next check |
| --- | --- | ---: | --- |
| Untagged | O03 | $50 | Check referral capture on the landing page. |
| Unmatched | O04 | $120 | Review the lookback window and visitor continuity. |
| Incomplete | O05 | $75 | Add the missing campaign parameter to the referral link. |

When a visitor has no complete campaign, incomplete tags take priority over an untagged visit for diagnosis. Neither receives campaign credit. Orders with a full refund remain in the count with zero net revenue.

## Limits

This is rule-based attribution. It cannot establish causal lift or profitability. The caller supplies period-matched orders and campaign costs plus the preceding visit history. The sample assumes stable visitor IDs and one currency. It excludes cross-device stitching, tax adjustments, repeated ad impression effects and the timing of refunds. Use synthetic or properly pseudonymized data for evaluation.
