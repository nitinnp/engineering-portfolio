# Escalation risk · from training to monitoring

> **Business decision** · [Try the scenario](https://nitinnp.github.io/engineering-portfolio/#demo-mlops-delivery)
>
> A support director must decide whether earlier warnings justify extra review work. Compare the model with the wait rule at the same daily review capacity.
>
> **Pilot metric** · Percentage of eventual escalations flagged within that review budget.
>
> **Implementation** · The [training pipeline](train.py) fits feature scaling and logistic regression on earlier tickets only. A [data leakage test](test_delivery.py) adds 1,000 minutes to every holdout wait and flips the labels. The fitted model must stay identical.

A support team has limited review capacity. Which tickets need a closer look, and how much work would a new scoring rule send to the queue? This offline demo fits a classifier, compares it with a simple waiting-time rule, and checks two later batches for changes that could overwhelm reviewers.

**Synthetic example.** The model missed 10 of 49 escalations on the holdout, compared with 25 for the waiting-time rule. A later shift raised the share of tickets flagged for review from 40.8% in training to 77.2%. These figures describe the included simulation only.

## Run locally

Use Python 3.10 or newer from this directory. The standard library is sufficient. The sample inputs and JSON outputs are included.

```sh
python3 -B -m unittest -v
python3 -B train.py --strict > run.json
python3 -B monitor.py data/stable.csv --artifact run.json --strict
python3 -B monitor.py data/shifted.csv --artifact run.json
```

To recreate the three CSV files from fixed seeds, run `python3 -B generate.py`. This overwrites the fixtures. The checked-in [release artifact](artifact.json), [stable report](stable.json) and [shifted report](shifted.json) let you inspect both examples without running code. Monitoring defaults to the checked-in artifact when `--artifact` is omitted.

With `--strict`, a rejected promotion or a monitoring status other than `stable` returns exit code 1 after writing JSON. A successful decision returns 0. CLI input errors return 2. Keep each training run in a separate file so a failed run cannot overwrite the last approved artifact.

## 1 · Evaluate a proposed release

[train.py](train.py) uses the first 360 tickets to fit a logistic regression and reserves the next 120 for evaluation. Sequence is chronological. The features describe the ticket at scoring time. The label records a subsequent escalation. Ticket IDs, outcome and sequence never enter the feature vector.

| Feature | Meaning at scoring time |
| --- | --- |
| `wait_minutes` | Elapsed wait for the current request |
| `reopen_count` | Times the same ticket has already reopened |
| `affected_services` | Number of services currently impacted |

The candidate standardizes each input with its training mean and population standard deviation. Full-batch gradient descent minimizes logistic loss with an L2 penalty on the weights. A positive coefficient increases the estimated log odds as that feature rises, holding the others fixed. Here, reopen count has the largest coefficient per standard deviation. These associations do not establish causation.

The baseline assigns a score of 0.65 when wait reaches 120 minutes and 0.20 otherwise. Both models flag scores of at least 0.50. Brier score measures mean squared error between forecast probability and observed outcome. Lower is better.

| Holdout metric | Wait rule | Candidate |
| --- | ---: | ---: |
| Accuracy | 65.0% | 82.5% |
| Recall | 49.0% | 79.6% |
| Brier score | 0.2357 | 0.1433 |
| Missed escalations | 25 | 10 |
| False alarms | 17 | 11 |
| Tickets sent for review | 41 | 50 |

The candidate sends nine more tickets for review, catches 15 more escalations and produces six fewer false alarms. The team would need capacity for the extra reviews.

[policy.json](policy.json) defines five checks. Holdout size must reach 100 with at least 20 outcomes of each class. Candidate recall must reach 65%. Accuracy must improve by at least three percentage points and Brier score must fall by at least 0.02. A failed check selects the baseline. A malformed input, missing class or constant training feature stops training.

The artifact records the feature order, split counts, recipe version, both models, metrics, policy, decisions and the selected model's training score profile. Its SHA-256 fingerprint covers the parsed input rows and policy. It helps trace a run to its inputs. Version the source separately to track code changes. Floating-point results can differ slightly across runtimes.

## 2 · Monitor a later batch

The on-call lead needs to know when to pause a rollout before a sudden change overwhelms reviewers. Track how many tickets the model flags above staffed capacity each day.

[monitor.py](monitor.py) reads the selected model and frozen references. It checks schema compatibility and decision consistency, rejects windows that overlap historical sequences and requests more data below 100 rows. Each sample batch has 180 unlabeled tickets.

| Signal | Stable window | Changed window | Alert when magnitude exceeds |
| --- | ---: | ---: | ---: |
| Mean wait change | −0.06 SD | +1.09 SD | 0.50 SD |
| Mean reopen change | +0.20 SD | +0.58 SD | 0.50 SD |
| Mean affected services change | +0.01 SD | −0.09 SD | 0.50 SD |
| Mean score change | +0.037 | +0.287 | 0.10 |
| Review rate change | +3.6 pp | +36.4 pp | 12 pp |
| **Decision** | **Stable** | **Review** | **Any breach** |

Each feature shift is the difference in means divided by the training standard deviation. Score and review-rate changes use the same training reference. Comparisons use six decimal places. The two simulated queues would receive 80 and 139 tickets respectively.

### Review and rollback plan

1. Pause further promotions. Check feed completeness, wait units, queue mix and changes in reopening policy. Correct and replay a faulty batch before considering a model change.
2. Check staffing against the projected queue. Review a sample of both flagged and unflagged tickets while waiting for outcome labels.
3. Once labels mature, compare the active model and prior approved version on the same window. Check misses, probability quality and workload against agreed limits.
4. If degradation is confirmed and the prior version performs acceptably, have the release owner restore its versioned artifact and verify the next window. Otherwise retain human triage and investigate a new candidate. Record the decision and follow-up owner.

## Scope and limits

All records are generated from invented ticket counters. No account data, personal identifiers or protected attributes are used. The synthetic outcome generator favors a logistic relationship. Validate any real application on independent, representative history and an untouched future window. Choose thresholds using actual staffing, error costs and historical variability.

Mean shifts can miss changes in variance, tails or the outcome relationship. Unlabeled batches cannot establish current accuracy. The scripts make local decisions and leave deployment, paging and rollback under human control.

## Test one shift against demand

```sh
python3 -B monitor.py data/shifted.csv --capacity 120 --include-queue
python3 -B monitor.py data/shifted.csv --capacity 139
python3 -B monitor.py data/stable.csv --capacity 79 --strict
```

A shift with 120 review slots is an illustrative staffing assumption. The stable batch flags 80 tickets and leaves 40 slots free. The changed batch flags 139 of 180 tickets and leaves **19 for another shift or manual triage**. Increasing capacity to 139 clears the shortfall but the drift signals still require review. The third command exits 1 because a single ticket exceeds staffing despite stable model signals.

The optional queue orders flagged cases by descending unrounded score and earlier sequence on ties. Only the requested number can enter the current shift. The remaining IDs stay visible in a separate overflow list. A missing outcome label prevents any estimate of how many of those 19 cases will escalate. Staffing affects the operational decision only. It never changes scores, classification thresholds or the selected model.
