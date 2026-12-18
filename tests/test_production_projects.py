import json
from concurrent.futures import ThreadPoolExecutor

import pytest

from agent_runtime.production_projects import ProductionError, create, session_id_for
from agent_runtime.session_index import SessionIndex


def production(key="s1", title="The Sea Next Door"):
    return {"version": 1, "title": title, "idea": "A fish", "style": "Live action",
            "scenes": [{"id": key, "shots": [{"id": "t1", "plan": {}}]}]}


def sessions(workspace):
    return SessionIndex(workspace).load()["sessions"]


def test_creates_one_real_project_per_production(tmp_path):
    first = create(tmp_path, production())
    assert first == session_id_for("s1")
    assert create(tmp_path, production(title="Retitled retry")) == first
    with ThreadPoolExecutor(4) as pool:
        assert set(pool.map(lambda _: create(tmp_path, production()), range(4))) == {first}
    record = sessions(tmp_path)[first]
    assert record["project_name"] == "The Sea Next Door"
    saved = json.loads((tmp_path / ".working_dir" / first / "production/production.json").read_text())
    assert saved == {"version": 1, "key": "s1", "production": production()}
    assert list(sessions(tmp_path)) == [first]
    assert create(tmp_path, production("s2")) != first


def test_finishes_a_claim_interrupted_before_the_session_record(tmp_path):
    session_id = session_id_for("s1")
    claim = tmp_path / ".working_dir" / session_id / "production"
    claim.mkdir(parents=True)
    (claim / "production.json").write_text(json.dumps({"version": 1, "key": "s1", "production": production()}))
    assert create(tmp_path, production()) == session_id
    assert list(sessions(tmp_path)) == [session_id]


def test_never_adopts_or_overwrites_an_unrelated_project(tmp_path):
    session_id = session_id_for("s1")
    index = SessionIndex(tmp_path)
    index.create(session_id=session_id, project_name="Mine")
    (tmp_path / ".working_dir" / session_id / "notes.txt").write_text("keep")
    with pytest.raises(ProductionError, match="already uses"):
        create(tmp_path, production())
    assert not (tmp_path / ".working_dir" / session_id / "production").exists()
    assert sessions(tmp_path)[session_id]["project_name"] == "Mine"

    other = session_id_for("s2")
    claim = tmp_path / ".working_dir" / other / "production"
    claim.mkdir(parents=True)
    (claim / "production.json").write_text(json.dumps({"version": 1, "key": "different", "production": {}}))
    with pytest.raises(ProductionError, match="already uses"):
        create(tmp_path, production("s2"))
    assert other not in sessions(tmp_path)


def test_rejects_bad_ids_and_linked_folders(tmp_path):
    for bad in (None, {}, {"scenes": []}, production(key=""), production(key="x" * 129)):
        with pytest.raises(ProductionError):
            create(tmp_path, bad)
    outside = tmp_path / "outside"
    outside.mkdir()
    (tmp_path / ".working_dir").mkdir()
    (tmp_path / ".working_dir" / session_id_for("s1")).symlink_to(outside)
    with pytest.raises(ProductionError, match="not safe"):
        create(tmp_path, production())
    assert list(outside.iterdir()) == []
