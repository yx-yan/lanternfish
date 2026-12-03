"""`lanternfish`: print current usage once, for checking without the menu bar.

`lanternfish --json` prints the same data in the shape of the app's usage.json snapshot.
"""

from __future__ import annotations

import argparse
from datetime import datetime

from . import snapshot
from .format import report
from .providers import fetch_all


def main() -> None:
    parser = argparse.ArgumentParser(prog="lanternfish", description="Print AI usage limits once.")
    parser.add_argument("--json", action="store_true", help="print JSON instead of text")
    args = parser.parse_args()
    usages = fetch_all()
    print(snapshot.dumps(usages, datetime.now()) if args.json else report(usages))


if __name__ == "__main__":
    main()
