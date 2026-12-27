# Invoice reconciliation

> **Business decision** · [Try the scenario](https://nitinnp.github.io/engineering-portfolio/#demo-invoice-reconciliation)
>
> A receivables manager has to decide which invoices warrant collection calls. Applying one customer’s credit to another’s shortfall understates the balance still due.
>
> **Pilot metric** · Dollar value of unresolved shortfalls at the weekly close, excluding credits.
>
> **Implementation** · The [CSV reconciler](reconcile.py) uses decimal arithmetic and rounds each receipt before summing. In the [rounding test](test_reconcile.py), two half-cent receipts settle a two-cent invoice. Rounding the combined amount would leave a cent outstanding.

Five synthetic invoices and five receipts yield **$1,410 outstanding**, **$30 in overpayments** and **three invoices to review**. The report keeps credits separate so one customer's excess payment cannot hide another customer's missing payment.

## Run and verify

Use Python 3.10+ in this folder. No packages or credentials are needed.

```sh
python3 reconcile.py invoices.csv receipts.csv
python3 reconcile.py invoices.csv receipts.csv --draft INV-104
python3 -m unittest -v
```

The first command prints [expected.json](expected.json). The files stay unchanged. To try other cases, supply copies of both CSV files with the same column headings.

The report ranks positive balances by amount, largest first, then by ID. The second command previews an **unsent** inquiry about the $1,250 outstanding on INV-104. Choose INV-102 for the $160 remaining after a partial payment. A matched, overpaid or unknown invoice cannot produce a draft. Because these files have no customer IDs, any unapplied receipt blocks all drafts until the reviewer resolves it. The tool has no email integration.

## Reading the results

| Invoice | Billed | Received | Balance | Finding |
| --- | ---: | ---: | ---: | --- |
| INV-101 | $480 | $480 | $0 | Matched |
| INV-102 | $900 | $740 | $160 | Short payment |
| INV-103 | $250 | $250 | $0 | Matched after $100 + $150 |
| INV-104 | $1,250 | $0 | $1,250 | Missing payment |
| INV-105 | $320 | $350 | −$30 | Overpaid |

## Input and exception rules

- Each invoice ID must be unique in the invoice file. Each receipt ID must be unique in the receipt file. Several distinct receipts can reference one invoice.
- Amounts are positive USD decimals with up to 12 integer digits and six fractional digits. Each line rounds to cents using Decimal and ROUND_HALF_UP before summing. An amount rounding to zero fails validation. JSON uses strings to preserve two decimal places.
- A receipt with an unknown invoice ID appears under **unapplied_receipts**. It changes no invoice totals. For example, adding a receipt for INV-999 to the sample creates an unapplied item.
- Invalid amounts, missing IDs, duplicate keys or incorrect columns stop the run. No partial report is returned.

This example assumes each payment belongs to one invoice. Multi-currency settlement, chargebacks and allocation across invoices require additional business rules.
