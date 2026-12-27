"""Create reproducible, entirely fictional ticket snapshots."""

import csv
from math import exp
from pathlib import Path
from random import Random

DATA = Path(__file__).with_name("data")
COLUMNS = ["ticket_id", "sequence", "wait_minutes", "reopen_count", "affected_services"]


def generate(path, start, size, seed, *, labeled=False, shifted=False):
    rng = Random(seed)
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream, lineterminator="\n")
        writer.writerow(COLUMNS + (["escalated"] if labeled else []))
        for sequence in range(start, start + size):
            wait = rng.randint(45, 240) if shifted else rng.randint(0, 180)
            reopens = rng.choice([0, 0, 0, 1, 1, 2, 3] if not shifted else [0, 1, 2, 2, 3])
            services = rng.choice([1, 1, 1, 2, 2, 3, 4])
            row = [f"T-{sequence:04d}", sequence, wait, reopens, services]
            if labeled:
                # Generate a noisy future outcome. Only snapshot features go into training.
                score = -4.7 + 0.023 * wait + 1.55 * reopens + 0.55 * (services - 1)
                row.append(int(rng.random() < 1 / (1 + exp(-score))))
            writer.writerow(row)


if __name__ == "__main__":
    DATA.mkdir(exist_ok=True)
    generate(DATA / "history.csv", 1, 480, 71, labeled=True)
    generate(DATA / "stable.csv", 481, 180, 72)
    generate(DATA / "shifted.csv", 661, 180, 73, shifted=True)
