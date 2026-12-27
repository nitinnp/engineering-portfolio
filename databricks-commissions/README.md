# Broker commissions on Databricks

> **Business decision** · [Try the scenario](https://nitinnp.github.io/engineering-portfolio/#demo-databricks-commissions)
>
> Which lines belong in the broker payout file? A carrier’s settlement manager risks paying the same commission twice when a batch contains replays or conflicting versions.
>
> **Pilot metric** · Duplicate payable movements per 10,000 input rows after a batch replay.
>
> **Implementation** · A [PySpark window](commissions.py) compares the smallest and largest normalized structs per transaction. A mismatch sends every version to review. The [repartitioning test](test_commissions.py) checks that changing Spark’s row distribution leaves the result unchanged.

The synthetic settlement contains ten lines. Three payable movements and seven exceptions reconcile to **$110.01** in net commissions.

| Broker | Payable movements | Calculation | Net |
| --- | ---: | --- | ---: |
| BR01 | 2 | $120 issue less a $20 return | $100.00 |
| BR02 | 1 | 10% of $100.05, rounded to cents | $10.01 |

### Verify a replay before publishing

The notebook builds a settlement plan for source lines 1, 3 and 4. It excludes one duplicate, both conflicting T004 rows and four invalid lines. Before writing gold, it recombines the two stored outputs and compares every decision with the original plan. An omitted line or two offsetting changes can escape a net-dollar check. Either stops publication here.

The small-file control keeps the ten decisions in memory and uses the known fixture size as its source count. For large files, compare on distributed batch and line keys and obtain the expected count from an independent source manifest.

## Follow the batch

[The Databricks source notebook](broker_commissions.py) uses [shared PySpark functions](commissions.py) at each stage.

1. **Bronze** preserves raw values, batch ID and source line order.
2. **Silver** normalizes case and spaces. Within one batch, identical transactions keep the first line. If payloads differ, every version of that key goes to exceptions. Broker, movement, premium and rate checks catch four more bad rows. Exceptions retain the reason and original source line.
3. **Gold** sums valid signed commissions by batch and broker. Rates use basis points. Integer arithmetic rounds half a cent away from zero before applying the sign. The notebook checks expected totals before writing and reads them back afterward.

## Run local checks

Use Python 3.12, Java 17 and a virtual environment in this directory. The local tests start Spark with two worker threads. They require no Databricks account.

```sh
python -m pip install -r requirements.txt
SPARK_LOCAL_IP=127.0.0.1 python -B -m unittest -v test_commissions
```

Seven Spark tests exercise the transformations, split and recombination, and deterministic replay. Eight additional tests cover the control plan, reference arithmetic and Delta write contract. Run these without Spark using `python -B -m unittest -v test_commissions.FixtureTests`. These tests use independently specified line outcomes and a mock writer. Actual Delta commits require a compatible runtime.

## Run the notebook in a development workspace

Place the notebook and the regular Python module in the same workspace directory on compatible Databricks compute. Use the runtime's bundled Spark. Select a disposable development catalog and reserve the schema `broker_commission_demo` exclusively for this sample. The notebook creates that schema and four managed Delta tables.

Run all cells twice. The second run should still return ten bronze rows, three silver rows, seven exceptions and two gold rows. Each write uses a validated batch ID and Delta `replaceWhere` to replace that complete batch. Replaying a corrected batch also removes stale rows from that batch. Other batches stay outside the predicate.

Each table commits separately. After interruption, rerun the complete batch and verify all assertions before consuming results. A live settlement system also needs a publication checkpoint across tables, source completeness checks, cross-batch reconciliation and approved commission rules. The policy limits and figures here are invented. No workspace credentials or live deployment are included.
