import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from agent_runtime.production_projects import create
from agent_runtime.studio_board import BoardError, build, run, status
from agents.camera_image_generator import _validate_camera_tree
from interfaces import Camera, ShotBriefDescription, ShotDescription

REPO = Path(__file__).resolve().parents[1]


def plan(camera, action, seconds=3, beats=None, sound="Rain", avoid="No text"):
    return {
        "version": 1, "preset": "film", "duration": seconds, "scene": "A detective waits",
        "style": "Live action, low-key", "subject": "A woman in a red scarf",
        "background": "Wet alley at night", "sound": sound, "avoid": avoid,
        "beats": beats if beats is not None else [{"id": "b-" + action, "start": 0, "end": seconds, "camera": camera, "action": action}],
    }


def production():
    two_beats = [
        {"id": "b1", "start": 0, "end": 2, "camera": "Wide shot", "action": "She enters"},
        {"id": "b2", "start": 2, "end": 4, "camera": "Close-up", "action": "She turns"},
    ]
    return {
        "version": 1, "preset": "film", "targetSeconds": 14, "language": "en", "idea": "A chase",
        "title": "Rain", "synopsis": "She is followed.", "style": "Live action, low-key",
        "continuity": "Red scarf on every shot", "avoid": "Logos",
        "scenes": [
            {"id": "s1", "title": "Alley", "setting": "Alley", "summary": "She waits", "shots": [
                {"id": "t1", "plan": plan("Wide shot", "She waits")},
                {"id": "t2", "plan": plan("Close-up", "Her eyes move")},
                {"id": "t3", "plan": plan("  wide   SHOT ", "A figure appears", sound="")},
            ]},
            {"id": "s2", "title": "Street", "setting": "Street", "summary": "She runs", "shots": [
                {"id": "t4", "plan": plan("Tracking", "She runs", seconds=4, beats=two_beats)},
            ]},
        ],
    }


class StudioBoardTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.workspace = Path(self.tmp.name).resolve()
        self.session = create(self.workspace, production())
        self.root = self.workspace / ".working_dir" / self.session / "production"
        self.board = self.root / "vimax"

    def tearDown(self):
        self.tmp.cleanup()

    def edit(self, change):
        path = self.root / "production.json"
        saved = json.loads(path.read_text())
        change(saved["production"])
        path.write_text(json.dumps(saved))

    def read(self, rel):
        return json.loads((self.board / rel).read_text())

    def mtimes(self):
        return {str(p.relative_to(self.board)): p.stat().st_mtime_ns for p in self.board.rglob("*") if p.is_file()}

    def test_builds_original_vimax_artifacts_from_the_production(self):
        self.assertEqual(status(self.workspace, self.session)["state"], "missing")
        self.assertFalse(self.board.exists())
        result = build(self.workspace, self.session)
        self.assertEqual(result, {"state": "ready", "sceneCount": 2, "shotCount": 4, "dependencyCount": 2,
                                  "duration": 13.0, "changedShots": 4})

        storyboard = [ShotBriefDescription.model_validate(item) for item in self.read("scene_0/storyboard.json")]
        self.assertEqual([(s.idx, s.cam_idx, s.is_last) for s in storyboard], [(0, 0, False), (1, 1, False), (2, 0, True)])
        shots = [ShotDescription.model_validate(self.read(f"scene_0/shots/{i}/shot_description.json")) for i in range(3)]
        self.assertEqual([s.cam_idx for s in shots], [0, 1, 0])
        first = shots[0]
        for text in ("She waits", "Wide shot", "[0-3s]", "red scarf", "Wet alley", "Live action", "Red scarf on every shot", "No text; Logos"):
            self.assertIn(text, first.visual_desc)
        self.assertEqual(first.audio_desc, "Rain")
        self.assertEqual(shots[2].audio_desc, "")
        self.assertEqual((first.ff_vis_char_idxs, first.lf_vis_char_idxs), ([], []))
        self.assertNotIn("<", first.visual_desc)

        cameras = [Camera.model_validate(item) for item in self.read("scene_0/camera_tree.json")]
        _validate_camera_tree(cameras)
        self.assertEqual([(c.idx, c.active_shot_idxs, c.parent_cam_idx, c.parent_shot_idx) for c in cameras],
                         [(0, [0, 2], None, None), (1, [1], 0, 0)])

        scene_1 = ShotDescription.model_validate(self.read("scene_1/shots/0/shot_description.json"))
        self.assertEqual((scene_1.idx, scene_1.is_last, scene_1.variation_type), (0, True, "large"))
        self.assertIn("[0-2s] Wide shot: She enters", scene_1.motion_desc)
        self.assertIn("[2-4s] Close-up: She turns", scene_1.lf_desc)

        manifest = self.read("manifest.json")
        by_id = {shot["id"]: shot for shot in manifest["shots"]}
        self.assertEqual(list(by_id), ["t1", "t2", "t3", "t4"])
        self.assertEqual((by_id["t4"]["start"], by_id["t4"]["end"]), (9.0, 13.0))
        self.assertEqual(by_id["t4"]["beats"][1], {"id": "b2", "start": 2, "end": 4, "camera": "Close-up", "action": "She turns"})
        self.assertEqual(by_id["t3"]["suggestedReferences"], [{"kind": "visual-anchor", "shotId": "t1", "sceneIndex": 0, "shotIndex": 0}])
        self.assertEqual(by_id["t3"]["constraints"]["avoid"], ["No text", "Logos"])
        self.assertEqual(by_id["t1"]["characters"], [])
        self.assertEqual(manifest["scenes"][0]["visualAnchorShotId"], "t1")
        self.assertEqual(set(manifest["files"]), {
            "scene_0/storyboard.json", "scene_0/camera_tree.json", "scene_1/storyboard.json", "scene_1/camera_tree.json",
            *[f"scene_0/shots/{i}/shot_description.json" for i in range(3)], "scene_1/shots/0/shot_description.json"})
        self.assertEqual(status(self.workspace, self.session)["state"], "ready")

    def test_rebuild_is_idempotent_and_incremental(self):
        build(self.workspace, self.session)
        before = self.mtimes()
        self.assertEqual(build(self.workspace, self.session)["changedShots"], 0)
        self.assertEqual(self.mtimes(), before)

        self.edit(lambda p: p["scenes"][0]["shots"][0]["plan"]["beats"][0].update(action="She waits, soaked"))
        result = status(self.workspace, self.session)
        # The anchor changed, so every shot that follows from it is stale too.
        self.assertEqual((result["state"], result["changedShots"]), ("stale", 3))
        self.assertEqual(build(self.workspace, self.session)["changedShots"], 3)
        after = self.mtimes()
        self.assertNotEqual(after["scene_0/shots/0/shot_description.json"], before["scene_0/shots/0/shot_description.json"])
        for unchanged in ("scene_0/shots/1/shot_description.json", "scene_0/camera_tree.json", "scene_1/storyboard.json"):
            self.assertEqual(after[unchanged], before[unchanged])
        self.assertEqual(status(self.workspace, self.session)["state"], "ready")

        self.edit(lambda p: p["scenes"][1]["shots"][0]["plan"].update(sound="Thunder"))
        self.assertEqual(status(self.workspace, self.session)["changedShots"], 1)

    def test_removed_shots_drop_only_their_own_files(self):
        build(self.workspace, self.session)
        (self.board / "notes.txt").write_text("mine")
        self.edit(lambda p: p["scenes"][0]["shots"].pop())
        self.assertEqual(status(self.workspace, self.session)["state"], "stale")
        self.assertEqual(build(self.workspace, self.session)["shotCount"], 3)
        self.assertFalse((self.board / "scene_0/shots/2").exists())
        self.assertEqual((self.board / "notes.txt").read_text(), "mine")
        self.assertTrue(self.read("scene_0/storyboard.json")[1]["is_last"])

    def test_manual_edits_and_unowned_files_are_conflicts(self):
        build(self.workspace, self.session)
        target = self.board / "scene_0/shots/1/shot_description.json"
        target.write_text(target.read_text().replace("Her eyes move", "My own edit"))
        self.assertEqual(status(self.workspace, self.session)["state"], "conflict")
        self.edit(lambda p: p["scenes"][0]["shots"][1]["plan"].update(sound="Thunder"))
        self.assertEqual(build(self.workspace, self.session)["state"], "conflict")
        self.assertIn("My own edit", target.read_text())

        other = tempfile.TemporaryDirectory()
        self.addCleanup(other.cleanup)
        workspace = Path(other.name).resolve()
        session = create(workspace, production())
        board = workspace / ".working_dir" / session / "production/vimax/scene_0"
        board.mkdir(parents=True)
        (board / "storyboard.json").write_text("[]")
        self.assertEqual(build(workspace, session)["state"], "conflict")
        self.assertEqual((board / "storyboard.json").read_text(), "[]")
        self.assertFalse((board.parent / "manifest.json").exists())

    def test_a_deleted_board_file_is_stale_and_rebuilt(self):
        build(self.workspace, self.session)
        (self.board / "scene_1/camera_tree.json").unlink()
        self.assertEqual(status(self.workspace, self.session)["state"], "stale")
        self.assertEqual(build(self.workspace, self.session)["state"], "ready")
        self.assertTrue((self.board / "scene_1/camera_tree.json").exists())

    def test_rejects_bad_ids_links_and_missing_productions(self):
        for bad in (None, "", "../x", "a/b", "x" * 97):
            with self.assertRaises(BoardError):
                status(self.workspace, bad)
        with self.assertRaises(BoardError):
            build(self.workspace, "production-unknown")
        with self.assertRaises(BoardError):
            run(self.workspace, {"sessionId": self.session, "operation": "render"})

        outside = self.workspace / "outside"
        outside.mkdir()
        self.board.symlink_to(outside, target_is_directory=True)
        with self.assertRaises(BoardError):
            build(self.workspace, self.session)
        self.assertEqual(list(outside.iterdir()), [])

    def test_a_linked_board_file_is_never_followed(self):
        build(self.workspace, self.session)
        secret = self.workspace / "secret.json"
        secret.write_text("keep")
        target = self.board / "scene_0/storyboard.json"
        target.unlink()
        target.symlink_to(secret)
        with self.assertRaises(BoardError):
            status(self.workspace, self.session)
        with self.assertRaises(BoardError):
            build(self.workspace, self.session)
        self.assertEqual(secret.read_text(), "keep")

    def test_unreadable_production_is_an_error(self):
        (self.root / "production.json").write_text("{")
        with self.assertRaises(BoardError):
            status(self.workspace, self.session)

    def cli(self, request):
        env = {**os.environ, "PYTHONPATH": str(REPO)}
        return subprocess.run([sys.executable, "-m", "agent_runtime.studio_board"], input=json.dumps(request),
                              capture_output=True, text=True, cwd=self.workspace, env=env, timeout=120)

    def test_command_line_contract(self):
        done = self.cli({"sessionId": self.session, "operation": "status"})
        self.assertEqual(done.returncode, 0)
        self.assertEqual(json.loads(done.stdout.strip().splitlines()[-1])["state"], "missing")
        done = self.cli({"sessionId": self.session, "operation": "build"})
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(json.loads(done.stdout.strip().splitlines()[-1])["state"], "ready")
        failed = self.cli({"sessionId": "../escape", "operation": "status"})
        self.assertNotEqual(failed.returncode, 0)
        self.assertIn("error", json.loads(failed.stdout.strip().splitlines()[-1]))

    def test_status_does_not_import_models(self):
        code = ("import sys, json; from pathlib import Path; from agent_runtime.studio_board import status; "
                f"print(status(Path('.').resolve(), {self.session!r})['state']); "
                "print(json.dumps(sorted(m for m in ('pydantic', 'interfaces', 'agents', 'pipelines') if m in sys.modules)))")
        done = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, cwd=self.workspace,
                              env={**os.environ, "PYTHONPATH": str(REPO)}, timeout=60)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(done.stdout.split(), ["missing", "[]"])

    @unittest.skipIf(sys.platform == "win32", "file locks are POSIX-only here")
    def test_status_waits_for_a_build_in_another_process(self):
        # The account MCP server reads status while the project worker may be building.
        import fcntl
        import time
        lock = open(self.workspace / ".vimax" / "studio-board.lock", "a+", encoding="utf-8")
        fcntl.flock(lock, fcntl.LOCK_EX)
        code = ("from pathlib import Path; from agent_runtime.studio_board import status; "
                f"print(status(Path('.').resolve(), {self.session!r})['state'])")
        reader = subprocess.Popen([sys.executable, "-c", code], stdout=subprocess.PIPE, text=True, cwd=self.workspace,
                                  env={**os.environ, "PYTHONPATH": str(REPO)})
        time.sleep(1.0)
        self.assertIsNone(reader.poll(), "status must wait while a build holds the lock")
        fcntl.flock(lock, fcntl.LOCK_UN)
        lock.close()
        self.assertEqual(reader.communicate(timeout=60)[0].split(), ["missing"])


if __name__ == "__main__":
    unittest.main()
