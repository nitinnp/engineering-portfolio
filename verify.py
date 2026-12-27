"""Run local suites, fail on errors and explicitly report opt-in checks."""

import argparse
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parent
PYTHON = [sys.executable, "-B", "-m", "unittest"]


def run(path: str, command: list[str]) -> None:
    print(f"\n== {path} · {' '.join(command)} ==", flush=True)
    subprocess.run(command, cwd=ROOT / path, check=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--polyglot", action="store_true", help="Also run Java and Node suites")
    parser.add_argument("--frameworks", action="store_true", help="Also test installed AI and UI frameworks")
    args = parser.parse_args()
    for project in (
        "answer-quality", "webhook-retries", "lead-routing", "invoice-reconciliation",
        "returns-assistant", "marketing-attribution", "mlops-delivery",
        "salesforce-integration", "lead-intake-pilot",
    ):
        run(project, PYTHON)
    run("ai-orchestration", PYTHON + ["test_policy"])
    run("databricks-commissions", PYTHON + ["test_commissions.FixtureTests"])
    if args.polyglot:
        run("java-claims-api", ["sh", "demo.sh", "test"])
        run("returns-assistant", ["node", "--test", "chat.test.cjs"])
        run("lead-intake-pilot/n8n", ["node", "--test", "workflow.test.mjs"])
        run("crypto-ledger", ["node", "--test", "ledger.test.mjs"])
        run("blockchain-access", ["node", "--test", "access.test.mjs"])
        run("angular-release-planner", ["node", "--test", "test/workflow.test.mjs"])
        run("evm-grants", ["node", "--test", "test/viewer.test.cjs"])
        run("portfolio", ["node", "--test", "lab.test.cjs"])
    else:
        print("Java and Node checks omitted. Use --polyglot to include them.")
    if args.frameworks:
        run("ai-orchestration", PYTHON + ["test_frameworks"])
        run("react-operations", ["npm", "test"])
        for project in ("react-operations", "angular-release-planner"):
            run(project, ["npm", "run", "build"])
    else:
        print("AI integration tests, React tests and UI builds omitted. See VERIFICATION.md.")
    print("Selected suites passed.")


if __name__ == "__main__":
    main()
