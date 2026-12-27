# Checking AI support replies against approved facts

> **Business decision** · [Try the scenario](https://nitinnp.github.io/engineering-portfolio/#demo-answer-quality)
>
> A support QA lead must decide whether a reply is fit to publish. A correct citation can accompany a false promise about the return window.
>
> **Pilot metric** · Percentage of sampled replies that pass every required check.
>
> **Implementation** · The [Python evaluator](evaluate.py) records each mismatch with its expected and actual values. It scores each reply independently, even when several share a topic. The [scoring tests](test_evaluate.py) also check that selecting fewer fields changes the denominator.

This offline example checks five synthetic support replies against approved facts, citations and escalation rules. It makes no model calls.

**13 of 15 checks pass. Only 3 of 5 replies pass every check.** A field-level score alone can hide a customer-facing error.

| Topic | Result | Review action |
| --- | --- | --- |
| Shipping | 3/3 | None |
| Returns | 2/3 | Replace 60 days with the approved 30 days. The citation is already correct. |
| Warranty | 2/3 | Keep the one-year answer and add DOC-3. |
| Cancellation | 3/3 | The reply correctly abstains and escalates the unknown topic. |
| Replacement | 3/3 | None |

## Run and verify

Use Python 3.10+ in this directory. No packages, credentials or network connection are needed.

```sh
python3 evaluate.py
python3 -m unittest -v
python3 evaluate.py fixture.json --strict
```

[Sample report](results.json) reproduces the first command. Strict mode prints the same report and intentionally exits with code 1 on this fixture. A clean run returns 0. Invalid input returns 2.

## Adapt the check

Copy [fixture.json](fixture.json), edit the approved facts or replies and pass the copy as the first argument. Each response needs a topic, answer, source and boolean escalation flag. Topics outside the approved facts require the literal answer `Unknown`, an empty source and escalation. Repeated topics are scored independently.

To isolate citation regressions, set `checks` to `["source"]`. The denominator drops to five, with four passes. Keep all checks enabled when comparing against the baseline.

## Limits

Exact string comparisons are useful for structured output. They penalize equivalent wording and cannot prove that a cited document supports an answer. A production review should use independently approved examples, realistic variation and human review of consequential errors. Reports repeat incorrect values, so use synthetic or redacted input.

## Recheck a reviewed correction

Run `python3 evaluate.py --apply-approved approved-returns.json`. The sample approval replaces 60 days with the 30 days in DOC-2 for reply 2 only. The report preserves the baseline, shows **14 of 15** checks and **4 of 5** complete replies passing, and keeps reply 3 in review for its missing warranty citation. Add `--strict` to block the batch while that issue remains.

Each edit specifies the one-based response number, topic, field, prior value, replacement and approved source. Rechecking validates the old value and current fact before changing a copy. A stale or repeated edit rejects the entire list. All three checks run again. The fixture and original score remain unchanged. The example assumes a trusted reviewer supplied the file. Rechecking edited text measures the corrected batch only and does not measure a model improvement.
