# Event-based access to off-chain documents

> **Business decision**
>
> A publishing manager withdrawing a draft must decide when to block downloads. Waiting for active grants to expire leaves rejected content accessible.
>
> **Pilot metric** · Successful document reads after withdrawal per 1,000 attempted reads.
>
> **Implementation** · The [Node.js projection](access.mjs) orders simulated events by block and log index before building a read-only view. The [access tests](access.test.mjs) reverse the input order of a grant and revocation in one block. The later log still wins.

This Node.js API combines a publisher’s visibility setting with a simulated EVM event history, grant deadlines and a finality boundary.

**Offline simulation.** All documents, addresses and events are invented. The fixtures are public. Anyone can select either demo viewer. This project contains no wallet authentication, live contract, blockchain connection, IPFS client or external storage integration.

## Run the example

Use Node.js 18.14 or newer in this directory. There are no package dependencies or installation steps.

```sh
node --test access.test.mjs
node server.mjs
```

The tests exercise the domain and HTTP handler in memory. The second command starts a local server bound to `127.0.0.1:8787`. In another terminal, compare these three requests.

```sh
curl -i -H 'X-Demo-Viewer: analyst' http://127.0.0.1:8787/v1/content/brief
curl -i -H 'X-Demo-Viewer: guest' http://127.0.0.1:8787/v1/content/brief
curl -i -H 'X-Demo-Viewer: analyst' http://127.0.0.1:8787/v1/content/draft
```

Only the first response includes the document. The other two return the same `404` response a missing document would receive. Stop the server with Ctrl+C.

## Try each scenario

[The fixture](snapshot.json) contains a local document catalog and a separate list of decoded events. At the simulated clock of 2026-01-01 00:00 UTC, the chain head is block 720 and the finalized boundary is block 716.

| Document ID | What happened to the analyst's permission | GET |
| --- | --- | ---: |
| `brief` | The grant sits exactly on the finalized boundary | 200 |
| `estimate` | A higher log index revokes an earlier grant in the same block | 404 |
| `draft` | A publisher hid the document while a grant remained active | 404 |
| `minutes` | Access expired at the exact second of the request | 404 |
| `forecast` | A new grant in block 717 awaits finalization | 404 |
| `appendix` | A pending revocation suspends an existing grant | 404 |

The guest has no grants. To simulate finalization, change `finalizedBlock` to 717 in a copy of the fixture and pass the resulting object to `createHandler`. The forecast then becomes readable by the analyst. The tests demonstrate that transition and a subsequent re-grant.

## How the decision works

1. [The projection](access.mjs) checks the configured simulated chain ID and emitter, the block bounds, event fields and publication state. A removed log, unsupported event or inconsistent snapshot prevents startup.
2. Replay in block and log-index order. Identical deliveries are idempotent. Two different records at one position invalidate the snapshot.
3. Only finalized grants can open access. A revoke closes it immediately, even before finality. This conservative choice may temporarily deny access after a chain reorganization. Rebuild from a complete corrected history before restoring access.
4. At read time, use the pair of content ID and normalized viewer address. Require a visible catalog item and an expiry strictly later than the request time. A future snapshot or one older than 300 seconds is unavailable. Times use Unix seconds. The sample clock is frozen for repeatability.
5. [The HTTP handler](server.mjs) returns only the document ID, title and body on success. All responses request private, no-store caching. An unknown viewer returns `403`, unsupported methods return `405`, and a stale or invalid clock returns `503` for a valid content route.

## Boundaries for a real service

The demo trusts the completeness of its input and the supplied finality boundary. A missing revocation in an incomplete feed could leave an obsolete grant active. A production reader would need independently verified viewer sessions, a monitored indexer with gap detection, durable checkpoints, reorganization recovery and an advancing clock. Keep the document store private and enforce the same checks before serving content from any alternate route. Revocation controls future reads only. It cannot recall a downloaded copy.

## Withdraw an active brief immediately

The in-process publishing desk separates publisher controls from its read-only HTTP handler. This sequence uses the [fixture](snapshot.json) and applies an editorial hold to the next request at the same URL.

```js
import { readFileSync } from 'node:fs';
import { createPublishingDesk, fixtureURL } from './server.mjs';
const desk = createPublishingDesk(JSON.parse(readFileSync(fixtureURL, 'utf8')));
const receipt = desk.withdraw('brief'); // Analyst GET now returns 404.
desk.restore(receipt);                 // Recheck the catalog and grant on the next GET.
```

Only the latest receipt object for that document can lift the hold. Clearing a hold never overrides a hidden document, absent permission or expired grant. The desk keeps holds in process memory. A real publisher needs durable controls across all server instances. A pending replacement grant can also shorten the current deadline immediately, while a proposed extension must reach finality before extending access.
