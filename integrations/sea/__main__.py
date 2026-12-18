import argparse
import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from .plan import CANDIDATES, make_plan, write_scene
from .preview import estimate


def main():
    parser = argparse.ArgumentParser(description="ViMax reveal-v2 local planner and MAGI preview")
    parser.add_argument("--originals", required=True, type=Path)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--export", type=Path, help="create a new ViMax scene directory")
    group.add_argument("--scene-dir", type=Path, help="read an existing ViMax scene")
    parser.add_argument("--trusted-root", type=Path, help="enable preview via trusted reveal-v2 directory")
    parser.add_argument("--select", choices=(*CANDIDATES, "all"))
    args = parser.parse_args()
    if args.select and not args.trusted_root:
        parser.error("--select requires --trusted-root")
    try:
        with TemporaryDirectory() as temp:
            root = args.scene_dir or args.export or Path(temp) / "scene_0"
            if not args.scene_dir:
                write_scene(root)
            cuts = make_plan(root, args.originals)
        report = dict(cuts=cuts, duration=cuts[-1]["end"])
        if args.trusted_root:
            report.update(asyncio.run(estimate(args.trusted_root, args.originals, cuts, args.select or "reveal")))
        print(json.dumps(report, ensure_ascii=False, indent=2))
    except (OSError, ValueError, KeyError, IndexError, TypeError) as exc:
        parser.error(str(exc) or type(exc).__name__)


if __name__ == "__main__":
    main()
