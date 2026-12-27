# Expiring document grants on a local EVM

> **Business decision** · [Try the scenario](https://nitinnp.github.io/engineering-portfolio/#demo-evm-grants)
>
> A licensing manager deciding whether to extend a viewer’s access needs the old grant to expire on time. A stale permission could expose licensed documents beyond the agreed term.
>
> **Pilot metric** · Incorrect grants per 1,000 permission checks at or after expiry.
>
> **Implementation** · The [Solidity registry](contracts/GrantRegistry.sol) checks the stored deadline against the block timestamp on each read. The [Ganache test](test/grants.test.cjs) shortens a grant, then mines blocks one second before expiry and exactly at expiry to check both outcomes.

The deploying account is the sole publisher in this demo. It can set, shorten or revoke a deadline for one document and viewer pair.

## Run the integration tests

Use Node.js 20 or 22 and npm in this directory.

```sh
npm install --no-audit --no-fund
npm test
```

The initial install retrieves the development dependencies. The [test suite](test/grants.test.cjs) then compiles Solidity 0.8.28 for Shanghai, starts Ganache in memory and deploys the bytecode through ethers. It uses three temporary accounts managed by Ganache. No wallet configuration, RPC endpoint or public chain is involved. Each run starts from an empty registry and discards the chain afterward.

## Contract behavior

| Operation | Effect |
| --- | --- |
| `grant(contentId, viewer, until)` | The issuer creates or replaces one future deadline and emits `AccessGranted`. |
| `revoke(contentId, viewer)` | The issuer removes the stored entry and emits `AccessRevoked`. A repeated revocation reverts. |
| `hasAccess(contentId, viewer)` | Returns true only while the stored deadline exceeds the current block timestamp. |
| `expiresAt(contentId, viewer)` | Returns Unix seconds, or zero when no entry exists. An expired entry remains readable until cleared or replaced. |

The suite also checks initial denial, input validation, event decoding, document and viewer isolation, issuer enforcement and revocation. Failed calls are checked against named Solidity errors.

## Using events off chain

The event payload exposes the document slug and viewer address. A grant also includes its expiry. Slugs must match `[a-z][a-z0-9-]{0,47}`. Use synthetic public identifiers only. Deadlines pass without an event, so a reader must check the time on every request.

This contract records permission only. A separate service must authenticate viewers, check publication state and handle chain finality before releasing private content. Revocation cannot recall downloaded copies. There is no payment logic, issuer rotation, external storage connection or live deployment. The contract has not been audited.

## Test the contractor preview

Run `node --test test/viewer.test.cjs` without installing packages. The standalone [reader](viewer.cjs) asks the registry for both grant status and deadline on each request. The new `checkGrant` view returns both from the same block. The reader also checks the server clock and current publication state before returning the file body. The local EVM integration test calls this same reader against the compiled contract.

In the example the publisher shortens access from 01:10 to 01:00 UTC. The contractor can read the brief at 00:59:59. At 01:00:00 the next request returns only a locked status, even if the block clock lags. A catalog withdrawal also blocks delivery. Registry errors or an invalid clock return an unavailable status without file content.

The caller supplies a trusted viewer identity, server clock and registry. A deployed service would need verified sessions, a chain finality policy, and an authenticated publisher. The reader controls future requests only.
