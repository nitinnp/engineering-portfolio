# Claims intake API

> **Business decision**
>
> An insurance claims supervisor needs a resubmission to return the existing claim without undoing an adjuster’s work. A duplicate claim can split the investigation across two files.
>
> **Pilot metric** · Percentage of retries that preserve both the claim reference and its latest review status.
>
> **Implementation** · A [synchronized Java method](src/Claims.java) compares immutable intake records separately from the current claim status. The [HTTP tests](test/ClaimsApiTest.java) verify that an exact retry preserves `IN_REVIEW` while a one-cent change triggers HTTP 409.

This Java 17 API accepts synthetic insurance claims and tracks each one from receipt through review and closure.

## Try it

From this directory, use a JDK 17 or later and a POSIX shell. No external packages, downloads, credentials or database are required.

```sh
sh demo.sh test
sh demo.sh test-http
sh demo.sh run 8080
```

The first command runs 41 requests against the HTTP handler in memory. The second runs the same checks over an ephemeral loopback port using the JDK HTTP client. Both use a fixed clock and stop automatically. Environments that block local sockets can run the first command. The last command starts the service on 127.0.0.1 until you press Ctrl+C.

From a second terminal, submit a synthetic claim for $124.50.

```sh
base=http://127.0.0.1:8080
curl -i "$base/health"
curl -i "$base/claims" -H 'Content-Type: application/json' \
  -d '{"reference":"DEMO-000001","category":"AUTO","lossDate":"2025-03-05","amountCents":12450}'
```

The first submission returns HTTP 201, a Location header pointing to `/claims/DEMO-000001` and a JSON representation.

```json
{
  "reference": "DEMO-000001",
  "category": "AUTO",
  "lossDate": "2025-03-05",
  "amountCents": 12450,
  "status": "RECEIVED",
  "revision": 1
}
```

Advance the claim and read its current state.

```sh
curl -i -X PATCH "$base/claims/DEMO-000001" -H 'Content-Type: application/json' \
  -d '{"status":"IN_REVIEW"}'
curl -i "$base/claims/DEMO-000001"
curl -i -X PATCH "$base/claims/DEMO-000001" -H 'Content-Type: application/json' \
  -d '{"status":"CLOSED"}'
```

Repeat the original POST. The response now returns HTTP 200 and `CLOSED`. Changing the amount while reusing the reference returns HTTP 409 and leaves the stored claim untouched.

## Protect an adjuster’s work

Read the current revision with a GET. If the claim is in review at revision 2, send `{"status":"CLOSED","expectedRevision":2}` to close it. The check and change share one lock. A stale reviewer who still has revision 1 gets HTTP 409 and must re-read the record. Even a repeated status with a stale revision fails. A repeated status with a current revision succeeds without incrementing the counter.

An accepted status transition increments the revision once. Resubmitting the original intake always returns the latest status and revision. Status-only updates remain supported for the simple walkthrough above. They do not check for a stale screen.

## Contract

| Operation | Behavior |
| --- | --- |
| GET /health | Returns 200 and a status of ok |
| POST /claims | Creates a claim or replays a matching submission |
| GET /claims/{reference} | Returns the current claim or 404 |
| PATCH /claims/{reference} | Accepts status and an optional expectedRevision. Repeating the current status succeeds. Skipping or reversing steps returns 409 |

The only path through the workflow is **RECEIVED → IN_REVIEW → CLOSED**. Closure records workflow progress only. The service makes no coverage or payment decisions.

Intake requires exactly four fields.

| Field | Accepted values |
| --- | --- |
| reference | DEMO- followed by six digits |
| category | AUTO, HOME or TRAVEL |
| lossDate | Valid YYYY-MM-DD from 2000-01-01 through today in UTC |
| amountCents | Integer USD cents from 1 to 100,000,000 |

Write requests use UTF-8 application/json up to 4,096 bytes. The parser accepts one flat object containing unique names, strings and signed 64-bit integers. Arrays, nested objects, decimals and other value types fall outside this profile. Errors include an `error` string. HTTP 400 indicates malformed or unsupported JSON, 405 an unsupported method, 413 an oversized body, 415 a missing or wrong media type and 422 a field validation failure.

## Design and limits

- [Claims.java](src/Claims.java) holds immutable records, a UTC clock and synchronized validation and updates. Integer cents avoid floating-point rounding.
- [ClaimsApi.java](src/ClaimsApi.java) handles routing, body limits, HTTP status codes and JSON responses. [Json.java](src/Json.java) implements the restricted wire format.
- [ClaimsApiTest.java](test/ClaimsApiTest.java) exercises retries, invalid transitions, malformed bodies, field boundaries and response headers. [MemoryExchange.java](test/MemoryExchange.java) supplies the socket-free transport.

This portfolio demo uses synthetic records only. All state disappears on restart. It has no authentication, authorization, durable storage, audit history or TLS. Keep it local and never submit real claim details. A production service would need those controls, transactional uniqueness across instances and a maintained JSON library.
