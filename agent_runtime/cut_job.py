"""Local edit export. Paths are resolved by the same-project HTTP handler."""
import json
import sys
from pathlib import Path
from .cut_render import render_cut

if __name__ == "__main__":
    job = json.load(sys.stdin)
    render_cut(job["shots"], job["transitions"], Path(job["output"]),
               portrait=job["portrait"], preview=job["preview"], music=job.get("music"), look=job.get("look"), normalize=job.get("normalize") is True)
