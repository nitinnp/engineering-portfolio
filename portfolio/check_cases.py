"""Compare declared test cases in two portfolio source trees (Python 3.10+).

Run "python3 portfolio/check_cases.py ../earlier-tree [--json]" from the new
tree. Supply --current PATH to inspect a different revision. Both trees need
their own portfolio/catalog.json. No test code is imported or run.

Rules for the conventions used in this repository:
  * Group by unique catalog folder. Look only in its own test locations so
    n8n is separate from lead intake. Exclude shared browser labs and builds.
  * Count unittest.TestCase test_* methods, excluding assertions and subTest
    iterations. Count named Node/TypeScript test() registrations. For a file
    with one container and t.test() children count only the leaf tests.
  * Count JUnit @Test methods and each string in @ParameterizedTest's
    @ValueSource. Count claims API expect() request cases, expanding its
    literal String[] input loop, once across both transports.
  * This is a source inventory. It measures neither execution nor coverage,
    independent scenarios, performance, quality or customer impact. Review
    these patterns when adopting new frameworks or generated cases.

Exit 0 if every folder has at least 30% more cases, 1 for a shortfall,
or 2 for missing inputs, changed catalog membership or unsupported syntax.
"""
import argparse
import ast
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
# Preserve the shape of quoted arguments while hiding their contents, so
# escaped JSON, embedded braces and commented-out calls do not inflate counts.
LITERALS = re.compile(
    r'//[^\n]*|/\*.*?\*/|""".*?"""|"(?:\\.|[^"\\])*"|'
    r"'(?:\\.|[^'\\])*'|\x60(?:\\.|[^\x60\\])*\x60", re.S
)


def folders(tree):
    catalog = json.loads((tree / "portfolio/catalog.json").read_text(encoding="utf-8"))
    names = {entry["folder"] for entry in catalog}
    if not names or any(not re.fullmatch(r"[a-z0-9-]+(?:/[a-z0-9-]+)*", name) for name in names):
        raise ValueError("Invalid project folders in catalog")
    return names


def python_cases(text):
    count = 0
    for cls in ast.parse(text).body:
        if not isinstance(cls, ast.ClassDef) or not any(
            ast.unparse(base) in {"TestCase", "unittest.TestCase"} for base in cls.bases
        ):
            continue
        names = [fn.name for fn in cls.body
                 if isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)) and fn.name.startswith("test_")]
        if len(set(names)) != len(names):
            raise ValueError(f"Duplicate test method in {cls.name}")
        count += len(names)
    return count


def node_cases(source):
    outer = len(re.findall(r'(?m)^\s*test\s*\(\s*""\s*,', source))
    nested = len(re.findall(r'(?m)^\s*await\s+t\.test\s*\(\s*""\s*,', source))
    if nested and outer != 1:
        raise ValueError("Cannot infer Node test containers")
    return nested or outer


def junit_cases(source):
    ordinary = len(re.findall(r"(?m)^\s*@Test\b", source))
    groups = re.findall(r'@ParameterizedTest\s+@ValueSource\s*\(\s*strings\s*=\s*\{([^{}]*)\}\s*\)', source)
    if len(groups) != len(re.findall(r"@ParameterizedTest\b", source)):
        raise ValueError("Unsupported JUnit parameter source")
    return ordinary + sum(group.count('""') for group in groups)


def claims_cases(source):
    # Count direct calls as well as those wrapped by revision(expect(...), ...).
    calls = r'\bexpect\s*\(\s*""\s*,'
    total = len(re.findall(calls, source))
    loops = re.findall(
        r'for\s*\(\s*String\s+\w+\s*:\s*new\s+String\s*\[\]\s*\{([^{}]*)\}\s*\)\s*\{([^{}]*)\}',
        source,
    )
    if len(loops) != len(re.findall(r"\bfor\s*\(", source)):
        raise ValueError("Unsupported claims request loop")
    for values, body in loops:
        total += (values.count('""') - 1) * len(re.findall(calls, body))
    return total


def cases(path):
    text = path.read_text(encoding="utf-8")
    if path.suffix == ".py":
        return python_cases(text)
    source = LITERALS.sub(lambda m: " " if m[0].startswith("/") else '""', text)
    if path.suffix == ".java":
        return claims_cases(source) if path.name == "ClaimsApiTest.java" else junit_cases(source)
    return node_cases(source)


def inventory(directory):
    if not directory.is_dir():
        raise ValueError(f"Missing project directory {directory}")
    files = {}
    for pattern in ("test*.py", "test.js", "*.test.*", "test/*.test.*", "test/*Test.java",
                    "src/test/java/**/*Test.java"):
        for path in sorted(directory.glob(pattern)):
            if path.suffix not in {".py", ".js", ".ts", ".cjs", ".mjs", ".java"}:
                continue
            count = cases(path)
            if not count:
                raise ValueError(f"No supported test declarations in {path}")
            files[path.relative_to(directory).as_posix()] = count
    return files


def comparison(previous, current):
    old, new = folders(previous), folders(current)
    if old != new:
        raise ValueError(f"Project lists differ. Check {sorted(old ^ new)}")
    projects = []
    for folder in sorted(old):
        before_files = inventory(previous / folder)
        after_files = inventory(current / folder)
        before, after = sum(before_files.values()), sum(after_files.values())
        if before == 0:
            raise ValueError(f"No baseline cases in {folder}")
        projects.append(dict(folder=folder, before=before, after=after,
                             percent_change=round(100 * (after - before) / before, 2),
                             meets_target=10 * after >= 13 * before,
                             before_files=before_files, after_files=after_files))
    return projects


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("baseline", type=Path, help="Root of the previous source tree")
    parser.add_argument("--current", type=Path, default=ROOT, help="New tree, defaults to this checkout")
    parser.add_argument("--json", action="store_true", help="Include counts per file")
    args = parser.parse_args()
    try:
        rows = comparison(args.baseline, args.current)
    except (OSError, ValueError, SyntaxError, KeyError, TypeError) as error:
        parser.error(str(error))
    before = sum(row["before"] for row in rows)
    after = sum(row["after"] for row in rows)
    below = [row["folder"] for row in rows if not row["meets_target"]]
    if args.json:
        print(json.dumps(dict(metric="Declared test cases", target_percent=30, before=before,
                              after=after, below_target=below, projects=rows), indent=2))
    else:
        print(f"{'Declared cases by folder':<30} {'Before':>6} {'After':>6} {'Change':>9}")
        for row in rows:
            flag = "" if row["meets_target"] else "  BELOW 30%"
            print(f"{row['folder']:<30} {row['before']:6} {row['after']:6} {row['percent_change']:+8.2f}%{flag}")
        print(f"{'Total':<30} {before:6} {after:6} {100 * (after-before)/before:+8.2f}%")
        print(f"{len(rows) - len(below)}/{len(rows)} folders meet the 30% case-count target.")
        print("Static inventory only. Run the project suites separately to verify behavior.")
    return int(bool(below))


if __name__ == "__main__":
    raise SystemExit(main())
