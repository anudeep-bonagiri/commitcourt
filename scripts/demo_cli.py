"""Work the court from a terminal: load, docket, ask.

load and ask open the store, so stop the server first: one process at a time.
"""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from court import cases, docket, memory  # noqa: E402
from court.errors import CourtError  # noqa: E402


def load(_: argparse.Namespace) -> None:
    for name, count in cases.load().items():
        print(f"{name}: {count} new entries")
    view = memory.graph()
    print(f"The graph holds {len(view.nodes)} nodes and {len(view.links)} links.")


def show_docket(_: argparse.Namespace) -> None:
    for commit in docket.commits():
        print(f"{commit.sha[:7]}  {commit.checkpoint_id or '-':26}  {commit.subject}")


def ask(args: argparse.Namespace) -> None:
    """What the court recalls for a question, word for word. No LLM."""
    for hit in memory.recall(args.question, [cases.LAW, cases.PRECEDENT], 5):
        print(f"[{hit.kind}] {hit.label}\n  {hit.text}\n")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(required=True)
    commands.add_parser("load").set_defaults(run=load)
    commands.add_parser("docket").set_defaults(run=show_docket)
    asking = commands.add_parser("ask")
    asking.add_argument("question")
    asking.set_defaults(run=ask)
    args = parser.parse_args()
    try:
        args.run(args)
    except CourtError as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
