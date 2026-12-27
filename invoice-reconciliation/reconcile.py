"""Reconcile USD invoices with receipts and report unapplied cash."""
import argparse
import csv
import json
import re
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

ZERO = Decimal("0.00")
CENT = Decimal("0.01")


def money(value: str) -> Decimal:
    """Round each incoming line independently to the nearest cent."""
    if not re.fullmatch(r"[0-9]{1,12}(?:[.][0-9]{1,6})?", value):
        raise ValueError(f"Invalid amount {value!r}")
    amount = Decimal(value).quantize(CENT, rounding=ROUND_HALF_UP)
    if amount <= ZERO:
        raise ValueError("Amount must be positive after rounding")
    return amount


def read_lines(path: Path, fields: list[str]):
    """Treat the first column as a unique record ID within each file."""
    seen = set()
    with path.open(encoding="utf-8-sig", newline="") as file:
        rows = csv.reader(file, strict=True)
        if next(rows, None) != fields:
            raise ValueError(f"{path.name} requires columns {fields}")
        for row in rows:
            try:
                if len(row) != len(fields) or any(not x or x.strip() != x for x in row):
                    raise ValueError("Malformed row, missing field or surrounding whitespace")
                if row[0] in seen:
                    raise ValueError(f"Duplicate {fields[0]} {row[0]!r}")
                seen.add(row[0])
                amount = money(row[-1])
            except ValueError as error:
                raise ValueError(f"{path.name} line {rows.line_num}: {error}") from error
            yield (*row[:-1], amount)


def classify(due: Decimal, paid: Decimal) -> str:
    if paid == ZERO:
        return "Missing payment"
    if paid == due:
        return "Matched"
    return "Short payment" if paid < due else "Overpaid"


def reconcile(invoices: Path, receipts: Path) -> dict:
    amounts = dict(read_lines(invoices, ["invoice_id", "amount"]))
    paid = dict.fromkeys(amounts, ZERO)
    unapplied = []
    for receipt, ref, amount in read_lines(receipts, ["receipt_id", "invoice_id", "amount"]):
        if ref not in amounts:
            unapplied.append({"receipt_id": receipt, "invoice_id": ref, "amount": str(amount)})
            continue
        paid[ref] += amount

    rows = []
    outstanding = credit = ZERO
    for ref, due in amounts.items():
        balance = due - paid[ref]
        outstanding += max(balance, ZERO)
        credit += max(-balance, ZERO)
        rows.append({
            "invoice_id": ref,
            "billed": str(due),
            "received": str(paid[ref]),
            "balance": str(balance),
            "finding": classify(due, paid[ref]),
        })
    return {
        "currency": "USD",
        "invoices": rows,
        "follow_up_order": [
            row["invoice_id"] for row in sorted(
                rows, key=lambda item: (-Decimal(item["balance"]), item["invoice_id"])
            ) if Decimal(row["balance"]) > ZERO
        ],
        "outstanding": str(outstanding),
        "overpayments": str(credit),
        "invoices_to_review": sum(r["finding"] != "Matched" for r in rows),
        "unapplied_receipts": unapplied,
    }


def draft_follow_up(report: dict, invoice_id: str) -> dict:
    """Prepare a single local preview. Unknown cash must be resolved before contact."""
    if report["unapplied_receipts"]:
        raise ValueError("Resolve unapplied receipts before drafting a payment request")
    if not invoice_id.isprintable() or invoice_id not in report["follow_up_order"]:
        raise ValueError("Select an outstanding invoice with a printable reference")
    row = next(item for item in report["invoices"] if item["invoice_id"] == invoice_id)
    balance = Decimal(row["balance"])
    return {
        "status": "Draft only",
        "invoice_id": invoice_id,
        "balance": row["balance"],
        "subject": f"Payment status for {invoice_id}",
        "body": (
            f"Our records show ${balance:,.2f} outstanding on invoice {invoice_id}. "
            "Could you confirm the payment status or share a payment reference?"
        ),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("invoices", type=Path)
    parser.add_argument("receipts", type=Path)
    parser.add_argument("--draft", metavar="INVOICE_ID", help="Preview an unsent payment inquiry")
    args = parser.parse_args()
    try:
        report = reconcile(args.invoices, args.receipts)
        if args.draft is not None:
            report["draft"] = draft_follow_up(report, args.draft)
    except (OSError, ValueError, csv.Error) as error:
        parser.error(str(error))
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
