"""Create, or find again, the project that holds a planner production.

The web bridge validates the production and calls this module so the project
is a real SessionIndex session. The project id is derived from the
production's identity (its first scene id), and the production file is
written before the session record, so a retry, a double submit or a restart
after a crash finds the same project instead of creating a second one.
"""

import hashlib
import json
import os
import sys
import uuid
from contextlib import contextmanager
from pathlib import Path

from .session_index import SessionIndex, fcntl

PRODUCTION_DIR = "production"
PRODUCTION_FILE = "production.json"
FILE_VERSION = 1


class ProductionError(ValueError):
    pass


def session_id_for(key: str) -> str:
    return "production-" + hashlib.sha256(key.encode("utf-8")).hexdigest()[:24]


@contextmanager
def _locked(index: SessionIndex):
    # A separate lock: SessionIndex.create takes sessions.lock itself.
    if fcntl is None:
        yield
        return
    with open(index.vimax_dir / "production-projects.lock", "a+", encoding="utf-8") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(handle, fcntl.LOCK_UN)


def _safe_dir(root: Path, path: Path) -> Path:
    if path.is_symlink() or (path.exists() and not path.is_dir()):
        raise ProductionError("The project folder is not safe to write.")
    if path.resolve() != path or not path.is_relative_to(root):
        raise ProductionError("The project folder is not safe to write.")
    return path


def _read(target: Path):
    if target.is_symlink():
        raise ProductionError("The saved production is not safe to read.")
    try:
        return json.loads(target.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as exc:
        raise ProductionError("The saved production is unreadable.") from exc


def _write(directory: Path, payload: dict) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    temporary = directory / f".production-{uuid.uuid4().hex}.tmp"
    try:
        with open(temporary, "x", encoding="utf-8") as handle:
            handle.write(json.dumps(payload, ensure_ascii=False, indent=2) + "\n")
        os.replace(temporary, directory / PRODUCTION_FILE)
    finally:
        temporary.unlink(missing_ok=True)


def _only_claim(root: Path) -> bool:
    """True when a folder holds nothing but an unfinished production claim."""
    entries = list(root.iterdir())
    return all(entry.name == PRODUCTION_DIR and entry.is_dir() and not entry.is_symlink() for entry in entries)


def create(workspace: Path, production: dict) -> str:
    scenes = production.get("scenes") if isinstance(production, dict) else None
    key = scenes[0].get("id") if isinstance(scenes, list) and scenes and isinstance(scenes[0], dict) else None
    if not isinstance(key, str) or not key or len(key) > 128:
        raise ProductionError("Invalid production.")
    index = SessionIndex(workspace)
    session_id = session_id_for(key)
    root = _safe_dir(index.working_root, index.working_root / session_id)
    with _locked(index):
        record = index.get(session_id)
        directory = _safe_dir(index.working_root, root / PRODUCTION_DIR) if root.exists() else root / PRODUCTION_DIR
        stored = _read(directory / PRODUCTION_FILE) if root.exists() else None
        if stored is None:
            # Never adopt a project or folder that this production did not claim.
            if record is not None or (root.exists() and not _only_claim(root)):
                raise ProductionError("Another project already uses this id.")
            _write(directory, {"version": FILE_VERSION, "key": key, "production": production})
        elif not isinstance(stored, dict) or stored.get("key") != key:
            raise ProductionError("Another project already uses this id.")
        if record is None:
            created = index.create(
                idea=str(production.get("idea", "")),
                style=str(production.get("style", "")),
                session_id=session_id,
                project_name=str(production.get("title", "")),
            )
            if created["session_id"] != session_id:
                raise ProductionError("Could not create the project.")
    return session_id


def main() -> int:
    try:
        request = json.load(sys.stdin)
        if not isinstance(request, dict) or request.get("action") != "create":
            raise ProductionError("Unknown production action.")
        session_id = create(Path.cwd().resolve(), request.get("production"))
    except ProductionError as exc:
        print("PRODUCTION_PROJECT_ERROR " + json.dumps(str(exc)), flush=True)
        return 2
    print("PRODUCTION_PROJECT " + json.dumps({"sessionId": session_id}), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
