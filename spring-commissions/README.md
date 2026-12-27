# Broker commission reconciliation

> **Business decision** · [Try the scenario](https://nitinnp.github.io/engineering-portfolio/#demo-spring-commissions)
>
> A brokerage controller must decide which balanced statements to challenge. A short commission and a smaller cancellation charge can cancel each other out in the total.
>
> **Pilot metric** · Sum of the absolute dollar discrepancies on statements that passed a net balance check.
>
> **Implementation** · The [Java engine](src/main/java/demo/commissions/CommissionEngine.java) rounds each commission with BigDecimal before applying the sign. A [half-cent test](src/test/java/demo/commissions/CommissionEngineTest.java) checks that a return rounds away from zero, so it can reverse the original charge exactly.

**Can a balanced statement still contain a payment error?** A broker expects $125 on a premium and owes $25 back on a cancellation. The statement shows $124 and a $24 recovery. Both net to $100. This Spring Boot API flags both discrepancies so a reviewer can resolve them individually.

This fictional example uses synthetic references and USD amounts. It performs a read-only calculation in memory and makes no payments.

## Run and explore

Use JDK 17 and Maven 3.8 or newer in this directory. The initial Maven build downloads dependencies. The project pins Spring Boot 3.5.7 and springdoc 2.8.13.

```sh
mvn -B test
mvn spring-boot:run
```

The server listens on 127.0.0.1. Open [Swagger UI](http://127.0.0.1:8080/swagger-ui/index.html) to try the operation or inspect the [generated OpenAPI document](http://127.0.0.1:8080/v3/api-docs). To reproduce the example from another terminal, run the following command.

```sh
curl -sS http://127.0.0.1:8080/api/v1/commissions/reconcile \
  -H 'Content-Type: application/json' \
  -d '{
    "lines": [
      {"reference":"DEMO-101","kind":"PREMIUM","premiumCents":100000,"rateBps":1250,"paidCents":12400},
      {"reference":"DEMO-102","kind":"RETURN_PREMIUM","premiumCents":20000,"rateBps":1250,"paidCents":-2400}
    ]
  }'
```

Expected HTTP 200 response

```json
{
  "expectedCents": 10000,
  "paidCents": 10000,
  "varianceCents": 0,
  "exceptionCount": 2,
  "absoluteVarianceCents": 200,
  "decision": "REVIEW",
  "lines": [
    {"reference":"DEMO-101","expectedCents":12500,"paidCents":12400,"varianceCents":-100,"status":"UNDERPAID","action":"REVIEW_TOP_UP","adjustmentCents":100},
    {"reference":"DEMO-102","expectedCents":-2500,"paidCents":-2400,"varianceCents":100,"status":"OVERPAID","action":"REVIEW_RECOVERY","adjustmentCents":-100}
  ]
}
```

## Review rules

The two lines carry **$2 in absolute discrepancies** even though the net variance is zero. The proposed adjustment uses the broker’s perspective. Adding it to the paid amount gives the expected amount. The controller reviews the $1 top-up and $1 recovery separately. To see a `CLEAR` decision, resubmit the statement with paid amounts of 12500 and −2500 cents. Each corrected line has action `NONE` and a zero adjustment. No money moves.

| Input | Meaning |
| --- | --- |
| lines | 1–500 entries from one broker statement, returned in input order |
| reference | Unique within the request. Use DEMO- followed by 3–8 digits |
| kind | PREMIUM earns a commission. RETURN_PREMIUM reverses it |
| premiumCents | Positive magnitude, up to 1,000,000,000 cents |
| rateBps | Integer basis points from 0 to 10,000. A rate of 1,250 means 12.5% |
| paidCents | Signed cash movement from the broker’s perspective, capped at ±1,000,000,000 cents |

Each line uses decimal arithmetic and rounds half a cent away from zero. Variance is the paid amount minus the expected commission. A positive result means the broker received too much or returned too little. Only a zero variance is MATCHED.

HTTP 400 identifies malformed requests, unsupported fields or invalid input. HTTP 422 rejects a repeated reference across the statement. Errors use problem details. No partial report is returned.

## Design and tests

The calculation engine runs independently of Spring. [The request model](src/main/java/demo/commissions/StatementRequest.java) validates the batch before calculation. [MockMvc tests](src/test/java/demo/commissions/CommissionApiTest.java) cover nested validation, fractional cents, duplicate references and the generated OpenAPI operation without opening a server port.

This single-statement model takes the agreed rate as input. A production workflow would need a versioned contract source, authenticated broker access, cross-statement duplicate checks and an audit trail for reviewer decisions. Keep real policy and payment information out of this demo.
