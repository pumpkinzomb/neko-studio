"""Determine the next Studio tag from the locked-in ViMax version, never a date tag."""
import re
import subprocess
import tomllib
from pathlib import Path


def studio_tag(version, rows, sha):
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise ValueError("Expected ViMax major.minor.patch")
    base = "v" + version
    highest = 0
    for line in rows:
        name, commit = line.split()
        match = re.fullmatch(re.escape(base) + r"(?:\.([0-9]+))?", name)
        if not match:
            continue
        if commit == sha:
            return name, False
        highest = max(highest, int(match[1] or 0))
    return f"{base}.{highest + 1}", True


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


if __name__ == "__main__":
    version = tomllib.loads(Path("pyproject.toml").read_text())["project"]["version"]
    sha = git("rev-parse", "HEAD")
    rows = git("for-each-ref", "--format=%(refname:strip=2) %(if)%(*objectname)%(then)%(*objectname)%(else)%(objectname)%(end)", "refs/tags")
    # Resolve annotated tags to the commit; lightweight refs already point there.
    print(studio_tag(version, rows.splitlines(), sha)[0])
