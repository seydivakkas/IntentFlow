import argparse
import json

from .engine import IntentFlow


def main(argv=None):
    parser = argparse.ArgumentParser(
        prog="intentflow",
        description="Offline intent prediction and query expansion.",
    )
    parser.add_argument(
        "--store",
        help="optional JSON file for locally persisted feedback",
    )
    commands = parser.add_subparsers(dest="command", required=True)

    analyze = commands.add_parser("analyze", help="analyze a query")
    analyze.add_argument("query")
    analyze.add_argument("--context", action="append", default=[])
    analyze.add_argument("--suggestions", type=int, default=3)

    feedback = commands.add_parser("feedback", help="teach the engine from feedback")
    feedback.add_argument("--query", required=True)
    feedback.add_argument("--intent")
    feedback.add_argument("--accept", action="append", default=[])
    feedback.add_argument("--reject", action="append", default=[])
    feedback.add_argument("--context", action="append", default=[])

    args = parser.parse_args(argv)
    engine = IntentFlow(args.store)
    if args.command == "analyze":
        analysis = engine.analyze(args.query, args.context, args.suggestions)
        print(json.dumps(analysis.to_dict(), ensure_ascii=False, indent=2))
    else:
        engine.learn(
            args.query,
            intent=args.intent,
            accepted_suggestions=args.accept,
            rejected_suggestions=args.reject,
            context=args.context,
        )
        print("Feedback saved.")


if __name__ == "__main__":
    main()
