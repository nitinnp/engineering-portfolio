# Verification guide

Start with Python 3.11+, Node 22.12+ and JDK 17+ on a machine with a POSIX shell. Each folder can also run independently. The default suite is offline and Python-only.

```sh
python3 verify.py
python3 verify.py --polyglot
```

## Check the browser workflows

Run `node --test portfolio/lab.test.cjs` for the interactive examples, including replay, undo, reset and checks against source fixtures. The browser follows the same input validation for manual and guided steps. Run `python3 portfolio/check_cases.py /path/to/earlier-tree` to compare declared tests by project between two source trees. The comparison counts cases, not code coverage or execution results.

## Automated build

[View the latest checks](https://github.com/nitinnp/engineering-portfolio/actions/workflows/verify.yml). The workflow runs from a clean checkout. Each command below can also run independently.

| Area | Verification |
| --- | --- |
| Python | Model training, drift monitoring, ledger, reconciliation, attribution, routing, answer quality and Salesforce contract tests |
| Spring Boot | Maven unit tests and MockMvc checks including validation and the OpenAPI contract |
| Databricks | Local PySpark transformations and control totals, plus separate notebook assertions for a development workspace |
| React | Reviewer interaction logic, server-rendered output and static build |
| Mobile | TypeScript checks, reservation tests, web export and JavaScript bundles for iOS and Android |
| Angular | State transitions and production compilation with strict templates |
| Java | Compile against Java 17, then exercise 41 requests both in memory and over HTTP |
| Blockchain and crypto | Event projection, HTTP responses, token reconciliation and a Solidity registry on a local EVM |
| LangChain and LangGraph | Source validation, manual triage, graph interrupt and resume, and both runnable examples |

Read [the AI workflow guide](ai-orchestration/README.md) before running the extra dependency checks. Use a clean Python environment with the indicated versions. The Angular project requires a network-enabled npm installation. The React project has a dependency lock. The included examples require no provider credentials.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r ai-orchestration/requirements.txt
(cd react-operations && npm ci)
(cd angular-release-planner && npm install)
python verify.py --polyglot --frameworks
(cd java-claims-api && sh demo.sh test-http)
(cd evm-grants && npm install && npm test)
(cd spring-commissions && mvn -B test)
(cd databricks-commissions && python -m pip install -r requirements.txt && SPARK_LOCAL_IP=127.0.0.1 python -B -m unittest -v test_commissions)
(cd mobile-booking && npm install && npm run typecheck && npm test && npm run build && npm run bundle)
```

A successful run of the default command only verifies the suites listed in its output. Declared version ranges in the AI and Angular examples should be locked after dependency resolution in the intended build environment. No live Salesforce, blockchain, model endpoint, payment processor or production data is used.
