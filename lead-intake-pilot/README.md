# Lead intake pilot

> **Business decision** · [Try the scenario](https://nitinnp.github.io/engineering-portfolio/#demo-lead-intake-pilot)
>
> A revenue operations manager needs to decide when to retry a Salesforce write after a timeout. A second Lead can put two reps on the same inquiry.
>
> **Pilot metric** · Duplicate Leads per 1,000 approved inquiries that required a retry.
>
> **Implementation** · Before the simulated Salesforce PATCH, [the delivery worker](pilot.py) commits a hold in SQLite. The [lost-response test](test_pilot.py) checks that the retry uses the same external ID after the CRM has already accepted the write.

Run one synthetic inquiry from a duplicate web submission through operator approval and a simulated Salesforce timeout.

## Run the walkthrough

Keep this folder beside [salesforce-integration](../salesforce-integration/). Use Python 3.11+ in this directory. No packages, credentials or network access are required.

```sh
python3 pilot.py
python3 -m unittest -v
```

The walkthrough produces **one review, two PATCH attempts and one simulated Lead**. A third delivery attempt sees the confirmed success and makes no request.

## Follow one submission

| Step | Decision |
| --- | --- |
| Intake | The handler accepts a decoded JSON object for `POST /v1/leads`. Only `source_id`, `company`, `last_name` and `inquiry` are allowed. |
| Duplicate check | SQLite stores the first normalized request under its stable form ID. An identical replay returns 200. Changed content under that ID returns 409 and preserves the original. |
| Assisted review | A deterministic keyword rule simulates an AI suggestion. An operator can reject even a positive suggestion. Approval and rejection are separate internal actions from the public form. |
| Delivery | Only approved records can start delivery. A committed hold protects uncertain writes. The [shared adapter](../salesforce-integration/adapter.py) sends only Company and LastName, using the form ID as the Lead external ID. |
| Recovery | Inspect held writes before a manual retry. After a lost response, the same external ID updates the existing simulated record. A confirmed success stops further delivery. |

### Trace WEB-42 through a lost acknowledgement

The walkthrough prints the history from `pilot.trace("WEB-42")`. SQLite stores the sequence, time and reviewer without copying the inquiry or raw CRM response into the journal. The first submission and its duplicate share one review. The first write starts, the reply goes missing and the second write updates the same record.

An ambiguous match follows a different path. HTTP 300 puts the lead on hold. Repeating a form or calling `deliver` again cannot bypass that hold. In the simulation, an internal reviewer records that the match was corrected using `pilot.resolve_match("WEB-42", "reviewer-2")`. This attestation cannot resolve a real CRM record or send a write. A separate operator retry is required. A further ambiguity blocks delivery again.

Additional tests cover attempts to submit approval through the form, conflicting retries after approval, ambiguous CRM matches and rejected inquiries.

## Limits

This offline example uses synthetic inputs, an in-memory SQLite database, one worker, scripted reviewer decisions and a fake Salesforce transport. The API handler runs in process. It makes no AI model calls. Form IDs are case-insensitive by design. Different IDs represent distinct inquiries even from the same company.

A live pilot needs authenticated reviewers, a durable queue, a unique CRM external ID, monitoring and reconciliation of unresolved holds. Check downstream automations separately because replaying a PATCH can trigger them again.
