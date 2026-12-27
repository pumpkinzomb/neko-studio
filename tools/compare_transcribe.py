"""Compare local Korean transcription models on one shared 16 kHz excerpt."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess

if __package__:
    from . import transcribe_compare as core
else:
    import transcribe_compare as core


def main(argv=None):
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source", type=Path)
    cli.add_argument("start", type=int, help="source start in milliseconds")
    cli.add_argument("duration", type=int, help="1–60000 milliseconds")
    cli.add_argument("--model", action="append", required=True, metavar="NAME=DIR",
                     help="repeat with local directories for " + ", ".join(core.MODELS))
    cli.add_argument("--reference", type=Path, help="UTF-8 plain text for this excerpt")
    cli.add_argument("--out", type=Path, required=True, help="new directory for report.json and word SRTs")
    args = cli.parse_args(argv)
    models = {}
    for spec in args.model:
        name, _, path = spec.partition("=")
        if name not in core.MODELS or not path.strip() or name in models:
            cli.error(f"Expected a unique NAME=DIR, got {spec!r}")
        models[name] = Path(path).expanduser().resolve()

    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")
    try:
        reference = args.reference.read_text(encoding="utf-8-sig") if args.reference else None
        pcm = core.extract(args.source, args.start, args.duration)
        args.out.mkdir(parents=True, exist_ok=False)
        quiet = core.quiet_ranges(pcm, args.start)
        report = dict(source=str(args.source.resolve()), sourceStartMs=args.start,
                      requestedDurationMs=args.duration, durationMs=len(pcm)/32,
                      sampleRate=core.RATE, language="ko", pcmSha256=hashlib.sha256(pcm).hexdigest(),
                      quietRangesMs=quiet, results=[])
        for name, folder in models.items():
            result = core.benchmark(name, folder, pcm, args.start, quiet, reference)
            srt = core.subtitles(result.get("words", []))
            if srt:
                result["srt"] = name + ".srt"
                (args.out / result["srt"]).write_text(srt, encoding="utf-8")
            report["results"].append(result)
            print(name, result["status"], result.get("error") or result.get("alignmentError") or "")
        output = args.out / "report.json"
        output.write_text(json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
                          encoding="utf-8")
        print(output)
        return int(any(r["status"] in ("error", "unavailable", "partial") for r in report["results"]))
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        cli.error(str(exc))


if __name__ == "__main__":
    raise SystemExit(main())
