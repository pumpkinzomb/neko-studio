import ast
import hashlib
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from integrations.sea.plan import make_plan, write_scene

REPO = Path(__file__).resolve().parents[1]
FAKE = """
import json, sys
from pathlib import Path
assert sys.flags.isolated and sys.dont_write_bytecode
for line in sys.stdin:
    msg = json.loads(line)
    with open("calls", "a") as log:
        log.write(line)
    if msg["method"] == "initialize":
        result = {"protocolVersion": msg["params"]["protocolVersion"]}
    elif msg["method"] == "notifications/initialized":
        continue
    else:
        assert msg["method"] == "tools/call"
        params = msg["params"]
        if params["name"] == "magi_scenes":
            data = dict(scenes=["tear", "face", "reveal", "whale", "shadow"])
        else:
            assert params["name"] == "magi_preview"
            data = dict(**params["arguments"], estimated_usd=0.20 if Path("discount").exists() else 0.25, within_cap=True, fingerprint="a"*64)
        result = dict(content=[dict(type="text", text=json.dumps(data))], isError=Path("fail").exists())
    print(json.dumps(dict(jsonrpc="2.0", id=msg["id"], result=result)), flush=True)
"""


class SeaTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.images = self.root / "originals"
        self.images.mkdir()
        for scene in ("tear", "face", "reveal", "whale", "shadow"):
            (self.images / f"{scene}.png").write_bytes(b"\x89PNG\r\n\x1a\nfake")
        self.scene = self.root / "scene_0"
        self.server = self.root / "magi_mcp/server.py"
        self.server.parent.mkdir()
        self.server.write_text(FAKE)

    def cli(self, *args, success=True):
        run = subprocess.run([sys.executable, "-BS", "-m", "integrations.sea",
                              "--originals", self.images, *args], cwd=REPO,
                             text=True, capture_output=True, timeout=10)
        self.assertEqual(run.returncode, 0 if success else 2, run.stderr)
        if success:
            return json.loads(run.stdout)

    def test_vimax_artifacts_and_timeline(self):
        report = self.cli("--export", self.scene)
        self.assertFalse((self.root / "calls").exists())
        self.assertEqual(report["duration"], 20)
        cuts = report["cuts"]
        self.assertEqual([(c["start"], c["end"], c["scene"]) for c in cuts], [
            (0, 3, "tear"), (3, 6, "face"), (6, 10, "reveal"), (10, 15, "whale"),
            (15, 16, "face"), (16, 20, "shadow")])
        self.assertEqual([c["idx"] for c in cuts if c["mode"] == "local"], [1, 4, 5])
        self.assertEqual(cuts[1]["source"], cuts[4]["source"])
        self.assertIn("눈", cuts[4]["visual"])
        self.assertIn("wallpaper", cuts[0]["motion"])
        self.assertTrue(all(c["audio"] for c in cuts))
        # Check against upstream declarations without importing Pydantic.
        tree = ast.parse((REPO / "interfaces/shot_description.py").read_text())
        fields = {cls.name: {f.target.id for f in cls.body if isinstance(f, ast.AnnAssign)}
                  for cls in tree.body if isinstance(cls, ast.ClassDef)}
        for i, brief in enumerate(json.loads((self.scene / "storyboard.json").read_text())):
            self.assertEqual(set(brief), fields["ShotBriefDescription"])
            path = self.scene / "shots" / str(i) / "shot_description.json"
            self.assertEqual(set(json.loads(path.read_text())), fields["ShotDescription"])
        self.cli("--export", self.scene, success=False)

    def test_edits_and_mismatched_index(self):
        write_scene(self.scene)
        path = self.scene / "shots/2/shot_description.json"
        doc = json.loads(path.read_text())
        doc["motion_desc"] = "edited"
        path.write_text(json.dumps(doc))
        self.assertEqual(self.cli("--scene-dir", self.scene)["cuts"][2]["preview"]["prompt"], "edited")
        path.write_text(json.dumps(dict(doc, idx=1)))
        with self.assertRaises(ValueError):
            make_plan(self.scene, self.images)

    def test_default_and_all(self):
        log = self.root / "calls"
        for options, scenes, cost in [([], ["reveal"], "0.25"),
                                      (["--select", "all"], ["tear", "reveal", "whale"], "0.75")]:
            log.write_text("")
            report = self.cli("--trusted-root", self.root, *options)
            self.assertEqual(report["total_usd"], cost)
            calls = [json.loads(line) for line in log.read_text().splitlines()]
            self.assertEqual([c["method"] for c in calls], ["initialize", "notifications/initialized"]
                             + ["tools/call"] * (len(scenes)+1))
            self.assertEqual(calls[2]["params"], dict(name="magi_scenes", arguments={}))
            for call, scene in zip(calls[3:], scenes, strict=True):
                args = call["params"]["arguments"]
                self.assertEqual(args, dict(scene=scene, duration=5, seed=17305,
                                            enhancePrompt=False, prompt=args["prompt"]))
                if scene == "reveal":
                    self.assertEqual(hashlib.sha256(args["prompt"].encode()).hexdigest(),
                                     "13395a6b65274f843df30ae8f53c4c11a72af3579f71fa31fe336064e1d58877")

    def test_total_uses_server_amounts(self):
        (self.root / "discount").touch()
        report = self.cli("--trusted-root", self.root, "--select", "all")
        self.assertEqual(float(report["total_usd"]), 0.60)

    def test_fail_closed(self):
        (self.root / "fail").touch()
        self.cli("--trusted-root", self.root, success=False)
        self.assertEqual(len((self.root / "calls").read_text().splitlines()), 3)

    def test_no_untrusted_execution(self):
        self.cli("--trusted-root", self.server.parent, success=False)
        self.cli("--trusted-root", self.root, "--select", "face", success=False)
        other = self.server.rename(self.root / "alternate.py")
        self.server.symlink_to(other)
        self.cli("--trusted-root", self.root, success=False)
        (self.images / "shadow.png").unlink()
        self.cli(success=False)
        self.assertFalse((self.root / "calls").exists())
