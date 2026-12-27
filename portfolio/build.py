"""Assemble a static, inspectable site from tracked files in a clean checkout."""

from __future__ import annotations

from hashlib import sha256
import json
from pathlib import Path
import shutil
import subprocess
from zipfile import ZIP_DEFLATED, ZipFile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
SITE = ROOT / "dist"
ARCHIVE = "Nitin-Puthalath-Engineering-Portfolio.zip"


def manifest() -> list[Path]:
    tracked = subprocess.check_output(["git", "ls-files", "-z"], cwd=ROOT)
    paths = [Path(p) for p in tracked.decode().split("\0") if p]
    for rel in paths:
        path = ROOT / rel
        if path.is_symlink() or not path.is_file() or not path.resolve().is_relative_to(ROOT):
            raise ValueError(f"Unexpected tracked path: {rel}")
    return paths


def assemble_catalog(paths: list[Path]) -> str:
    projects = json.loads((HERE / "catalog.json").read_text(encoding="utf-8"))
    for shared in ("overview.jpg", "overview.mp4"):
        if Path("reels") / shared not in paths:
            raise ValueError(f"Missing overview media: {shared}")
    for item in projects:
        folder = Path(item["folder"])
        files = {
            path.relative_to(folder).as_posix(): (ROOT / path).read_text(encoding="utf-8")
            for path in paths
            if path.is_relative_to(folder) and not path.name.startswith(".")
            and path.name != "package-lock.json"
        }
        if item["entry"] not in files or "README.md" not in files:
            raise ValueError(f"Incomplete project: {folder}")
        if item.get("visual") and Path(item["visual"]) not in paths:
            raise ValueError(f"Missing figure: {folder}")
        if "film" in item:
            for suffix in (".mp4", ".jpg"):
                asset = Path("reels") / (item["folder"] + suffix)
                if asset not in paths or (ROOT / asset).stat().st_size == 0:
                    raise ValueError(f"Missing walkthrough asset: {asset}")
        item["files"] = files
    order = sorted(item["film"]["order"] for item in projects if "film" in item)
    if order != list(range(1, 14)):
        raise ValueError(f"Expected 13 ordered walkthroughs, got {order}")
    print(f"Verified {len(projects)} project views")
    return "const projects = " + json.dumps(projects, ensure_ascii=False) + ";\n"


def build(include_apps: bool) -> None:
    paths = manifest()
    SITE.mkdir(exist_ok=True)
    for name in ("site.css", "lab.js", "lab.css"):
        shutil.copyfile(HERE / name, SITE / name)
    (SITE / "projects.js").write_text(assemble_catalog(paths), encoding="utf-8")
    for rel in paths:
        if rel.parts[0] in ("visuals", "reels"):
            (SITE / rel).parent.mkdir(exist_ok=True)
            shutil.copyfile(ROOT / rel, SITE / rel)
    # Bust the poster and video cache on the same publication as the source.
    media = {rel.name: sha256((ROOT / rel).read_bytes()).hexdigest()[:16]
             for rel in paths if rel.parts[0] == "reels"}
    script = (HERE / "site.js").read_text(encoding="utf-8")
    (SITE / "site.js").write_text("const reelVersions = " + json.dumps(media) + ";\n" + script,
                                  encoding="utf-8")
    (SITE / "returns").mkdir(exist_ok=True)
    for name in ("chat.html", "chat.css", "chat.js"):
        target = "index.html" if name == "chat.html" else name
        shutil.copyfile(ROOT / "returns-assistant" / name, SITE / "returns" / target)
    if include_apps:
        for name, src in (("mobile", "mobile-booking/dist"),
                          ("react", "react-operations/dist"),
                          ("angular", "angular-release-planner/dist/release-desk/browser")):
            if not (ROOT / src / "index.html").is_file():
                raise ValueError(f"Build {name} before packaging.")
            shutil.copytree(ROOT / src, SITE / name, dirs_exist_ok=True)
    with ZipFile(SITE / ARCHIVE, "w", compression=ZIP_DEFLATED) as bundle:
        for rel in paths:
            bundle.write(ROOT / rel, Path("engineering-portfolio") / rel)
    with ZipFile(SITE / ARCHIVE) as bundle:
        if bundle.testzip() is not None:
            raise ValueError("Invalid source archive")

    # Keep a cached script or ZIP from a previous deployment out of new pages.
    document = (HERE / "index.html").read_text(encoding="utf-8")
    for asset in ("site.css", "site.js", "lab.js", "lab.css", "projects.js", "returns/chat.js", ARCHIVE):
        version = sha256((SITE / asset).read_bytes()).hexdigest()[:16]
        if f'"{asset}"' not in document:
            raise ValueError(f"Missing reference to {asset}")
        document = document.replace(f'"{asset}"', f'"{asset}?v={version}"')
    (SITE / "index.html").write_text(document, encoding="utf-8")


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--catalog-only", action="store_true", help="Skip copying frontend builds")
    build(include_apps=not parser.parse_args().catalog_only)
