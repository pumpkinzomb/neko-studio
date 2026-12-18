"""The Sea Next Door v0.1 — ViMax scene artifacts and editorial timing."""

import json
from pathlib import Path

from agent_runtime.shot_actions import frame, read_doc

REVEAL = (
    "@Image1 supplies the composition, actor, torn wallpaper, relative scale of the whale, lighting and colors. "
    "Single 5-second over-the-shoulder take, inside the apartment. Keep the camera locked and the wall edges steady. "
    "0–1s: the man holds his breath. Silver glints ripple along the nearest fish. "
    "1–4s: the school banks left in one coherent wave, nearby fish moving faster than the distant shoal. "
    "As they turn, open a dark lane of water below the whale. "
    "The same distant whale drifts very slowly left, barely a fraction of its body length. "
    "4–5s: hold on the vast space between the man and the whale. Keep one whale, with its silhouette and scale intact throughout."
)

# End time, original, camera, variation, first frame, last frame, movement, sound.
CUTS = (
    (3, "tear", 0, "medium", "남자의 손이 젖은 꽃무늬 벽지를 잡는다.", "찬 푸른 틈이 드러난다.",
     "@Image1 Keep the framing fixed. The man's hand tears the wet floral wallpaper down and to the left, "
     "exposing a narrow slit of cold blue light.", "젖은 종이가 찢어지는 마찰음"),
    (6, "face", 1, "small", "한국인 남자가 입을 살짝 벌린다.", "눈에 바다의 반사광이 어른거린다.",
     "얼굴로 천천히 다가간다.", "가까이 들리는 숨"),
    (10, "reveal", 2, "small", "남자의 어깨 너머로 찢어진 벽 가장자리와 바다가 보인다.",
     "벽 가장자리는 고정된 채 물고기 떼와 먼 고래가 왼쪽으로 움직인다.", REVEAL, "숨을 멈추고 경이로운 현악이 열린다."),
    (15, "whale", 3, "medium", "고래의 측면이 보인다.", "고래가 왼쪽으로 유영한다.",
     "@Image1 Hold the side view. The whale swims left, sweeping its tail once. Preserve its scale and silhouette.",
     "현악에 불협화음이 스며든다."),
    (16, "face", 4, "small", "한국인 남자의 눈 인서트.", "눈동자에 바다가 비친다.",
     "얼굴 원본을 눈 중심으로 확대해 고정한다.", "15초 눈 인서트에서 숨이 멎는다."),
    (20, "shadow", 5, "large", "바닷속에 고래가 작게 보인다.", "압도적인 존재가 고래 위의 빛을 덮어 암전된다.",
     "고래 위에서부터 빛을 가려 암전한다.", "16초 정적 후 저음"),
)
CANDIDATES = ("tear", "reveal", "whale")


def write_scene(root: Path):
    root.mkdir()
    board = []
    for idx, (_, _, camera, variation, first, last, motion, audio) in enumerate(CUTS):
        brief = dict(idx=idx, is_last=idx == len(CUTS)-1, cam_idx=camera,
                     visual_desc=f"{first} {last}", audio_desc=audio)
        board.append(brief)
        shot = dict(**brief, variation_type=variation, variation_reason=f"{first} → {last}",
                    ff_desc=first, lf_desc=last, ff_vis_char_idxs=[], lf_vis_char_idxs=[],
                    motion_desc=motion)
        folder = root / "shots" / str(idx)
        folder.mkdir(parents=True)
        (folder / "shot_description.json").write_text(json.dumps(shot, ensure_ascii=False, indent=2), encoding="utf-8")
    (root / "storyboard.json").write_text(json.dumps(board, ensure_ascii=False, indent=2), encoding="utf-8")


def make_plan(root: Path, originals: Path):
    root, originals = root.resolve(), originals.resolve()
    board = read_doc(root, root / "storyboard.json")
    if not isinstance(board, list) or len(board) != len(CUTS):
        raise ValueError("reveal-v2 requires six shots")
    cuts = []
    start = 0
    for idx, brief in enumerate(board):
        end, scene = CUTS[idx][:2]
        shot = read_doc(root, root / "shots" / str(idx) / "shot_description.json")
        for doc in (brief, shot):
            if (not isinstance(doc, dict) or type(doc.get("idx")) is not int or doc["idx"] != idx
                    or doc.get("is_last") is not (idx == len(board)-1)
                    or type(doc.get("cam_idx")) is not int or not isinstance(doc.get("audio_desc"), str)
                    or not isinstance(doc.get("visual_desc"), str) or not doc["visual_desc"].strip()):
                raise ValueError(f"invalid ViMax shot {idx}")
        if (brief["cam_idx"] != shot["cam_idx"] or shot.get("variation_type") not in ("small", "medium", "large")
                or not all(isinstance(shot.get(k), str) and shot[k].strip()
                           for k in ("motion_desc", "variation_reason", "ff_desc", "lf_desc"))):
            raise ValueError(f"incomplete shot description {idx}")
        source = frame(originals, originals, scene)
        if not source or Path(source).suffix != ".png":
            raise ValueError(f"missing original {scene}.png")
        with open(source, "rb") as stream:
            if stream.read(8) != b"\x89PNG\r\n\x1a\n":
                raise ValueError(f"invalid PNG signature for {scene}")
        cut = dict(idx=idx, start=start, end=end, scene=scene, source=source,
                   visual=brief["visual_desc"], motion=shot["motion_desc"],
                   audio=shot["audio_desc"], mode="local")
        if scene in CANDIDATES:
            prompt = shot["motion_desc"]
            if len(prompt) > 4000:
                raise ValueError("prompt exceeds 4000 characters")
            cut.update(mode="candidate", preview=dict(scene=scene, prompt=prompt, duration=5,
                                                       seed=17305, enhancePrompt=False))
        cuts.append(cut)
        start = end
    return cuts
