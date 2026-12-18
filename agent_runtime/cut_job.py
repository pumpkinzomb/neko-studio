"""Local edit export. Paths are resolved by the same-project HTTP handler."""
import json
import sys
from pathlib import Path
from .cut_render import render_cut

if __name__ == "__main__":
    job = json.load(sys.stdin)
    profile = (job.get("look") or {}).get("output", {})
    if not isinstance(profile, dict):
        raise ValueError("Invalid export profile")
    render_cut(job["shots"], job["transitions"], Path(job["output"]),
               resolution=profile.get("resolution",1080), fps=profile.get("fps",30), quality=profile.get("quality","standard"),
               progress=lambda index: print(index, flush=True), portrait=job["portrait"], preview=job["preview"], music=job.get("music"), look=job.get("look"), normalize=job.get("normalize") is True)
