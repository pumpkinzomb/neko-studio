"""Import the local rough cut once, with ViMax stopped.

From the ViMax root run
    .venv/bin/python3 import_reveal.py /absolute/path/to/reveal-v2

The new active project is reveal-v2. Open Artifacts → Storyboard for the
six stills and Artifacts → Files → idea2video/final_video.mp4 for the rough cut.
"""

import argparse
import json
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory

from agent_runtime.session_index import SessionIndex

PROJECT = "reveal-v2"
FRAMES = ("tear", "face", "reveal", "whale", "face", "shadow")


def stage(source: Path, workflow: Path) -> None:
    def copy(relative: Path, output: Path) -> None:
        file = source
        for part in relative.parts:
            file = file / part
            if file.is_symlink():
                raise ValueError(f"Refusing linked input: {relative}")
        if not file.is_file() or not file.stat().st_size:
            raise ValueError(f"Missing or empty input: {relative}")
        if file.suffix == ".json":
            json.loads(file.read_text(encoding="utf-8"))
        output.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(file, output)

    scene = Path("vimax-scene-v1")
    target = workflow / "scene_0"
    copy(scene / "storyboard.json", target / "storyboard.json")
    for index, name in enumerate(FRAMES):
        shot = Path("shots") / str(index)
        description = shot / "shot_description.json"
        copy(scene / description, target / description)
        copy(Path("originals") / f"{name}.png", target / shot / "first_frame.png")
    copy(Path("reveal.mp4"), workflow / "final_video.mp4")


def import_reveal(source: Path, root: Path) -> Path:
    work = root / ".working_dir"
    project = work / PROJECT
    state = root / ".vimax"
    registry = state / "sessions.json"
    for path in (work, project, state, registry, state / "sessions.lock",
                 state / "memory.md", state / "logs", state / "sessions.json.tmp"):
        if path.is_symlink():
            raise ValueError(f"Refusing linked destination: {path}")
    if project.exists() or (state / "sessions.json.tmp").exists():
        raise FileExistsError("Project directory or pending session write already exists")
    # SessionIndex.create normally deduplicates IDs. Refuse even a registry-only match.
    if registry.exists():
        sessions = json.loads(registry.read_text(encoding="utf-8"))["sessions"]
        if PROJECT in sessions or any(s.get("project_name") == PROJECT for s in sessions.values()):
            raise FileExistsError(f"Project already registered: {PROJECT}")

    with TemporaryDirectory(dir=root) as temp:
        workflow = Path(temp) / "idea2video"
        stage(source.resolve(strict=True), workflow)
        project.mkdir(parents=True, exist_ok=False)
        workflow.rename(project / "idea2video")
        SessionIndex(root).create(session_id=PROJECT, project_name=PROJECT)
    return project


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("source", type=Path, help="reveal-v2 directory")
    try:
        print(import_reveal(parser.parse_args().source, Path(__file__).resolve().parent))
    except (OSError, ValueError, KeyError) as error:
        parser.error(str(error))
