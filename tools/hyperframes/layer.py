"""Offline, JSON-only HyperFrames overlay generator."""
import argparse
import html
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
PACKAGE = HERE / "node_modules/hyperframes"
FPS = 24


def composition(spec):
    frames = spec["frames"]
    cues = spec["cues"]
    if type(frames) is not int or not 24 <= frames <= 720 or not isinstance(cues, list) or not cues:
        raise ValueError("Expected 24–720 frames and nonempty cues")
    clips, tweens = [], []
    last = {"title": 0, "caption": 0}
    for i, cue in enumerate(cues):
        kind, text = cue["kind"], cue["text"]
        start, end, size = cue["start"], cue["end"], cue["size"]
        color, accent = cue["color"], cue["accent"]
        if (kind not in last or any(type(v) is not int for v in (start, end, size))
                or not last[kind] <= start <= end - 12 or end > frames or not 28 <= size <= 88):
            raise ValueError("Invalid kind, cue order, frame interval or size")
        if (not isinstance(text, str) or not text.strip() or len(text)*size > 1060
                or not text.isprintable() or not all(isinstance(c, str) and re.fullmatch(
                    r"#[a-fA-F0-9]{6}", c) for c in (color, accent))):
            raise ValueError("Expected printable single line within safe area and #RRGGBB colors")
        last[kind] = end
        clips.append(f'''<div id="cue{i}" class="clip {kind}" data-start="{start/FPS}"
 data-duration="{(end-start)/FPS}" data-track-index="{int(kind == 'caption')}">
 <span style="font-size:{size}px;color:{color};--accent:{accent}">{html.escape(text)}</span></div>''')
        exit_mode = cue.get("exit", "cut")
        if exit_mode not in ("cut", "fade"):
            raise ValueError("Expected exit cut or fade")
        tweens.append(f'''tl.fromTo("#cue{i} span", {{y:12,opacity:0.25}},
 {{y:0,opacity:1,ease:"power2.out",duration:5/24,immediateRender:false}}, {start}/24);''')
        if exit_mode == "fade":
            tweens.append(f'tl.to("#cue{i} span", {{opacity:0,duration:4/24,ease:"none"}}, {end-4}/24);')
    return f'''<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><style>
body {{margin:0;background:transparent;font-family:"Apple SD Gothic Neo","Noto Sans CJK KR",sans-serif}}
#main {{position:relative;width:1280px;height:720px;overflow:hidden;background:transparent}}
.clip {{position:absolute;left:8%;right:8%;display:flex;white-space:pre}}
span {{font-weight:700;line-height:1.24;letter-spacing:-.035em}}
.title {{top:37%}}
.title span {{border-top:5px solid var(--accent);padding-top:18px;text-shadow:0 2px 9px #081620aa}}
.caption {{bottom:11%;justify-content:center}}
.caption span {{background:#101b29dc;padding:10px 23px;border-left:5px solid var(--accent)}}
</style></head><body>
<div id="main" data-composition-id="main" data-start="0" data-duration="{frames/FPS}"
 data-width="1280" data-height="720" data-fps="24">
{chr(10).join(clips)}
</div>
<script src="./gsap.min.js"></script>
<script>
const tl = gsap.timeline({{paused:true}});
{chr(10).join(tweens)}
tl.set({{}}, {{}}, {frames}/24);
window.__timelines = window.__timelines || {{}};
window.__timelines.main = tl;
</script></body></html>'''


def render(spec, out):
    source = composition(spec)
    if not shutil.which("sandbox-exec"):
        raise RuntimeError("This renderer requires macOS sandbox-exec")
    chrome = Path(os.environ.get("CHROME_HEADLESS_SHELL", "")).resolve()
    if chrome.name != "chrome-headless-shell" or not os.access(chrome, os.X_OK):
        raise ValueError("Set CHROME_HEADLESS_SHELL to an installed chrome-headless-shell")
    if json.loads((PACKAGE / "package.json").read_text())["version"] != "0.10.77":
        raise ValueError("Run npm ci in tools/hyperframes")
    if out.exists() or out.is_symlink():
        raise FileExistsError(out)
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        root = Path(tmp).resolve()
        project = root / "source"
        project.mkdir()
        (project / "index.html").write_text(source, encoding="utf8")
        shutil.copyfile(PACKAGE / "dist/vendor/npm/gsap@3.15.0/dist/gsap.min.js", project / "gsap.min.js")
        # HyperFrames uses single-process capture over a pipe inside Seatbelt.
        env = dict(PATH=os.environ["PATH"], HOME=str(root), TMPDIR=str(root), CI="1", CODEX_SANDBOX="seatbelt",
                   HYPERFRAMES_BROWSER_PATH=str(chrome), HYPERFRAMES_NO_TELEMETRY="1",
                   HYPERFRAMES_NO_CAPTURE_DOTENV="1", HYPERFRAMES_NO_ORPHAN_CLEANUP="1",
                   HYPERFRAMES_SKIP_SKILLS="1", DO_NOT_TRACK="1")
        movie = root / "overlay.mov"
        subprocess.run(["sandbox-exec", "-f", HERE / "local.sb", "node", PACKAGE / "bin/hyperframes.mjs", "render", project,
                        "--format", "mov", "--prores-profile", "4444", "--fps", "24",
                        "--browser-timeout", "15", "--workers", "1", "--no-browser-gpu", "--refuse-outside-files",
                        "--no-best-effort", "--output", movie], cwd=root, env=env, check=True)
        result = root / "result"
        result.mkdir()
        for asset in (movie, project / "index.html", project / "gsap.min.js"):
            asset.rename(result / asset.name)
        result.rename(out)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("spec", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    render(json.loads(args.spec.read_text(encoding="utf8")), args.output.absolute())
