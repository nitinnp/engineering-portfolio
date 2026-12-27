# ERC-20 transfer reconciliation

> **Business decision**
>
> Can a treasury controller close the wallet ledger after a block is replaced? Counting a transfer that disappeared can overstate the closing balance.
>
> **Pilot metric** · Absolute difference between the calculated and observed close in token base units.
>
> **Implementation** · The [reconciler](ledger.mjs) collects removed log identities before computing balances with BigInt. A [replay test](ledger.test.mjs) delivers a removal before the original transfer and verifies that the orphaned transfer never changes the balance.

Eight synthetic notifications become three wallet activity rows. One payment is delivered twice, one disappears when a block is replaced, one failed receipt is ignored and one transfer concerns another wallet. The remaining activity reconciles to the last base unit.

| Movement | Token amount |
| --- | ---: |
| Opening balance | 10.000000000000000000 |
| Incoming | +5.000000000000000001 |
| Self-transfer, excluded from net flow | 0.500000000000000000 |
| Outgoing | −1.250000000000000000 |
| Calculated and observed close | 13.750000000000000001 |

## Run locally

Use Node.js 18+ in this directory. There are no packages, wallet connections, keys or network requests.

```sh
node ledger.mjs fixture.json
node --test ledger.test.mjs
```

Compare the printed JSON with [expected.json](expected.json). The CLI also accepts a JSON document on standard input with a single dash argument. Exit codes are 0 for a match, 1 for a difference and 2 for an input error. To try a mismatch, reduce the last digit of closingUnits by one in a copy of the fixture. The difference is the observed balance minus the calculated balance.

The `orphaned` audit lists each discarded log and the surviving hash observed at that height, if available. Block 103 loses a two-token debit and the active block contains a 1.25-token debit. Only the active debit affects the running balance. The report gives a signed `differenceUnits` string and a review decision, so even one missing base unit is visible.

## How the reconciliation works

- Supply a complete snapshot of decoded Transfer notifications for one token and chain. The opening balance precedes the first block. The closing balance includes the last block. Amounts arrive as integer strings and use BigInt until display.
- The block hash and block-wide log index identify a log. Exact redeliveries count once. Conflicting payloads fail. A replacement block has a different hash.
- Unresolved competing block hashes cause rejection. The remaining events are ordered by block height and log index. Receipt status 0 is ignored defensively. A self-transfer appears in the activity report without affecting either flow total.
- Each block hash has one height. An active transaction must have one block and receipt status across its logs. A transaction from a discarded block can appear in the replacement. Each running balance must stay in the unsigned 256-bit range even if a later transfer would make the final balance match.

The input is a simulated feed, including a deliberately inconsistent failed receipt. A live service would verify block ancestry, finality and receipt provenance, obtain both balances at the correct block boundaries, and rescan on reorganization. A missing removal cannot always be inferred from a partial feed. Rebasing or nonstandard tokens may change balances outside transfer events. A matching final balance does not prove the history is complete.
