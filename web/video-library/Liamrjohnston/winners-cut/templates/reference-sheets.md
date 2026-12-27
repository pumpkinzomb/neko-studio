The agent generates, inspects and locks consistent reference assets before making scene key frames.

# Reference sheets and location plates

Use [image-prompt.md](image-prompt.md) for every request. The following fields are production records, not questions for the viewer.

## Character or creature

- Asset ID and version: [actual service-native asset after generation]
- Name and original design: [identity, role]
- Face, hair, silhouette, proportions and height: [fixed details]
- Wardrobe and accessories: [colour, material, fit, fixed side]
- Anatomy and count rules: [limbs, eyes, markings, one subject per view]
- Required views: [front, side or back, face detail]
- Expressions and useful poses: [only those needed for this story]
- Panel layout: [consistent subject, neutral backdrop, no decorative text]
- Fixed voice description: [exact string, or No voice]
- Optional audio reference: [actual ID, authority to use, exposed connector field]
- Model, prompt version, request ID and ledger row: [actual records]
- Review: [view-to-view match, faults, fix, selected version, evidence]

Repeat for each recurring subject. A sheet is incomplete until its actual image has been inspected. Never pass the whole sheet as the scene's first frame.

## Location plate and prop

- Location ID and original setting: [name]
- Empty master plate: [wide view showing geography, actual asset]
- Landmarks, entrances and distances: [fixed arrangement]
- Ground plane and subject scale: [measurable relationships]
- Light sources, direction, shadow direction and time: [fixed]
- Palette and colour exceptions: [permitted use]
- Useful reverse or detail views: [only as needed]
- Recurring prop: [dimensions, shape, material, colour, ownership]
- Prop reference asset: [actual asset]
- Model, prompt version, request ID and ledger row: [records]
- Review and selected version: [observed facts]

A location plate supplies geography. A scene key frame supplies the camera position and composition. Keep those roles distinct.

## Scene key frames

| Scene | Locked design and location assets | Opening composition and state | Start image ID/version | End image, if supported | Agent review |
| --- | --- | --- | --- | --- | --- |
| [ID] | [real IDs] | [positions, pose, hands, light] | [actual] | [actual or omitted] | [pass/fault and evidence] |

Generate a single frame in the final aspect ratio. It must show the planned first instant, with no sheet panels or studio background. Any extra reference image passed to the connector needs an exposed field and a stated role.

## Original example: The Last Drop

Tavi: round face, short dark curls, amber knee-length cotton coat, blue scarf with one short loose end, charcoal boots. Show front, back and face detail with identical proportions. Add a hand detail holding a small blue ceramic cup with no handle.

Mossbell Roof Station: tiled roof, low curved wall, stair entrance far left, waist-high plinth with round glass rain gauge at right. Pale grey sky, soft upper-left light. Tavi stays left of the gauge. The gauge has exactly one light.

Opening frames: S01 wide, cup at Tavi's waist and red gauge; S02 medium, cup beginning to lift under one drop and red gauge; S03 close, filled cup poised above the opening and red gauge. S03 changes the light only after pouring.

Reuse the brief's fixed voice wording. Asset IDs remain pending until real generation and review. These directions are not completed references.
