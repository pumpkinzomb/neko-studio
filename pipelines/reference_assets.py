"""Whole reference assets for image conditioning, never video start frames."""
from pathlib import Path
from hashlib import sha256
from uuid import uuid4
from utils.text import safe_path_component


def asset_prompt(kind, name, design, style):
    if kind == "background":
        layout = "One continuous establishing image of this location. Show layout, materials and lighting. No people, panels or alternate views."
    else:
        detail = ("Show the same face, hair, proportions, clothing and accessories. Full body, neutral stance."
                  if kind == "character" else
                  "Show identical proportions, mechanics, materials, markings and asymmetric details. No hands or people.")
        layout = ("One unified turnaround sheet on a single neutral canvas. Front, three-quarter, profile and rear views "
                  "of ONE identical subject, aligned at equal scale, with even light and no cropping. " + detail)
    return f"{layout} Landscape 16:9. No labels or grid lines. {kind}: {name}. Design: {design}. Style: {style}"


async def materialize(generator, path, prompt):
    if not path.is_file():
        path.parent.mkdir(parents=True, exist_ok=True)
        out = await generator.generate_single_image(prompt=prompt, aspect_ratio="16:9")
        temp = path.with_name(f".{uuid4().hex}.png")
        try:
            out.save(str(temp))
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)
    return str(path)


def read_look_board(root):
    """Only explicitly staged, provider-approved stills. No URL fetch or arbitrary paths."""
    import json
    from PIL import Image
    folder = Path(root) / "look_references"
    manifest = folder / "board.json"
    if folder.is_symlink() or manifest.is_symlink() or not manifest.is_file():
        return []
    try:
        if manifest.stat().st_size > 32768:
            return []
        board = json.loads(manifest.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    result = {}
    for row in board if isinstance(board, list) else []:
        if not isinstance(row, dict) or row.get("provider_approved") is not True:
            continue
        name, note = row.get("file"), row.get("observe")
        if not isinstance(name, str) or not isinstance(note, str) or not note.strip():
            continue
        if Path(name).name != name or Path(name).suffix.lower() not in (".png", ".jpg", ".jpeg"):
            continue
        path = folder / name
        try:
            if path.is_symlink() or not path.is_file() or path.stat().st_size > 5_000_000:
                continue
            with Image.open(path) as im:
                if im.format not in ("JPEG", "PNG") or im.width * im.height > 12_000_000:
                    continue
                im.verify()
        except (ValueError, OSError, SyntaxError, Image.DecompressionBombError):
            continue
        result[str(path)] = note.strip()[:300]
        if len(result) == 3:
            break
    return list(result.items())


async def cast_sheet(generator, root, character, style):
    name = character.identifier_in_scene
    folder = Path(root) / "character_portraits" / f"{character.idx}_{safe_path_component(name)}"
    design = f"{character.static_features or ''}; {character.dynamic_features or ''}"
    path = await materialize(generator, folder / "turnaround.png", asset_prompt("character", name, design, style))
    return {name: {"turnaround": {"path": path, "description": reference_label("character", name)}}}


def reference_label(kind, name):
    if kind == "background":
        return f"[Location] {name}: use spatial layout and lighting, not the camera angle."
    return (f"[Sheet] {kind} {name}: ALL views depict ONE subject. Match its design in the requested pose. "
            "Never reproduce the sheet, panels, white backdrop or multiple copies.")


async def shot_assets(generator, root, shots, style):
    """Prepare once before concurrent camera jobs; same ID is shared across scenes."""
    result = {}
    for shot in shots:
        for asset in getattr(shot, "reference_assets", []):
            if asset.frame == "last_frame" and shot.variation_type == "small":
                continue
            key = sha256(f"{asset.kind}:{asset.asset_id}".encode()).hexdigest()[:24]
            path = Path(root) / "reference_assets" / asset.kind / f"{key}.png"
            prompt = asset_prompt(asset.kind, asset.asset_id, asset.design, style)
            image = await materialize(generator, path, prompt)
            for frame in ("first_frame", "last_frame"):
                if asset.frame not in ("both", frame):
                    continue
                pairs = result.setdefault((shot.idx, frame), [])
                if not any(p == image for p, _ in pairs):
                    pairs.append((image, reference_label(asset.kind, asset.asset_id)))
    return result
