# Preview CRM lead assignments

> **Business decision** · [Try the scenario](https://nitinnp.github.io/engineering-portfolio/#demo-lead-routing)
>
> A sales operations manager can compare territory rules before moving New Jersey business leads to a specialist. The wrong rule order can send those leads to the general queue.
>
> **Pilot metric** · Share of rerouted leads whose new owner disagrees with the approved territory map.
>
> **Implementation** · The [assignment function](route.py) validates the state code before evaluating wildcard rules and records every matching rule in priority order. The [routing tests](test_route.py) cover both a missing state and two teams competing for one lead.

This offline preview applies Salesforce-style rules to five synthetic inquiries and records the reason for every exception.

**Four of five leads route automatically.** The remaining lead needs a state before anyone can assign it confidently.

| Lead | Segment | State | Decision |
| --- | --- | --- | --- |
| L-01 | Business | NJ | Business sales |
| L-02 | Personal | CA | West |
| L-03 | Personal | NY | Northeast |
| L-04 | Business | TX | Business sales |
| L-05 | Personal | Missing | Manual review |

## Run and verify

Use Python 3.10+ in this directory. No dependencies, network access or Salesforce account are needed.

```sh
python3 route.py
python3 -m unittest -v
python3 route.py fixture.json --strict
```

The first command reproduces [results.json](results.json). Strict mode prints the same output and exits with code 1 when a record needs review or matches multiple rules. This example intentionally triggers that signal. A clean run returns 0. Invalid input returns 2.

## Try a territory change

Run both comparisons on the same five inquiries without editing any files.

```sh
python3 route.py --nj last
python3 route.py --nj first
```

Both runs detect an overlap for L-01. With the specialist last, Business sales keeps the lead. With the specialist first, NJ business takes ownership. L-05 still needs manual review. The `impact` report separates an owner change from a change to lower-priority matches and counts any new manual reviews. The `compare(data, proposed_rules)` function also accepts an arbitrary proposed rule list.

To test your own rules, copy [fixture.json](fixture.json) and add this rule to the beginning of the rules array.

```json
{"id": "nj-specialist", "segment": "Business", "states": ["NJ"], "team": "NJ business"}
```

Run `python3 route.py revised.json` with your copy. L-01 moves to NJ business. Its previous rule appears in `lower_priority_matches`, so the reviewer can see the consequence of changing rule order.

The first matching rule wins. An asterisk covers all well-formed state codes. Missing fields, invalid state formats and unmapped combinations go to manual review. Lead fields are trimmed and matched without regard to case. Rule lists require uppercase two-letter codes. Duplicate record IDs or malformed configuration stop the run.

## Limits

The demo checks state code format only. It does not validate geography, look up active users, balance queues, update CRM records or retain prior runs. Production rollout would require a sandbox comparison, approval of routing exceptions and monitoring of queue ownership. Use synthetic or redacted records for previews.
