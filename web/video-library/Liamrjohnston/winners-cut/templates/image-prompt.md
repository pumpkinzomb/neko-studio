Build original reference sheets, empty location plates and shot key frames, then repair one observed fault at a time.

# Image prompt

Choose an image model actually exposed by the connector and record its ID, supported reference fields, size, batch count and maximum credit cost. These are separate request settings. The headings below are prompt text.

## Base structure

```text
PURPOSE
[Character sheet / creature sheet / prop sheet / empty location plate /
single scene start frame / optional end frame].

REFERENCE ROLES
[Real attached asset]: use only [identity/design/layout/style/composition].
Do not take [background, lighting, pose or panel layout that does not apply].
[Without inputs: state the original design fully.]

SUBJECT AND LOCKS
[Face, proportions, silhouette, wardrobe, materials, palette and scale.]
[Exact counts and distinguishing features.]
[For a location: fixed entrances, landmark, layout and light sources.]

LAYOUT AND COMPOSITION
[Sheet: same subject in all panels; specify view per panel,
consistent scale and neutral background; no decorative text.]
[Location: empty establishing view with readable geography.]
[Key frame: one shot, no panels; opening pose and screen positions,
camera height/angle/distance, framing and eyelines.]

LOOK AND LIGHT
[Copy relevant style, texture, palette, light direction and shadows.]
[Sheet backdrop is neutral and excluded from the subject's colour rules.]

PRESERVE / EXCLUDE
[What must match earlier assets.]
[No extra limbs/subjects, borrowed characters, brands, logos or unwanted text.]
```

## Choose the correct deliverable

| Kind | Must establish | Must not be mistaken for |
| --- | --- | --- |
| Character/creature sheet | Identity and anatomy across useful views | A finished scene opening |
| Prop sheet | Shape, material, dimensions, colour | A new scene composition |
| Empty location plate | Layout, entrances, landmarks, scale, light | A command to copy every camera angle |
| Start key frame | Exact first frame of the planned action | A mood board or contact sheet |
| End key frame | Exact intended landing state | An available connector feature without checking |

Inspect the result. Assign a version and actual asset ID only after generation. Save the request, ledger row, faults and selection reason. Reuse passing images across scenes.

## Fix-only-one-thing edit

```text
TARGET: [existing image ID].
CHANGE ONLY: [one property in one named region or all matching panels].
Match [desired reference detail, perspective, lighting and texture].
PRESERVE EXACTLY: [identity, pose, anatomy, costume, camera, light,
layout, palette and all other correct details].
Do not add anything else.
```

If an edit endpoint is missing, record that limitation and use a supported reference-based image reroll only if available and budgeted. Do not pretend a text-only request can preserve exact pixels.

## Original examples: The Last Drop

Character sheet: three panels showing the same adult Tavi, front full body, back full body, face close-up. Round face, short dark curls, amber knee-length coat, blue scarf with one loose end, charcoal boots. Soft pencil lines and flat colour. Same proportions and wardrobe in every view. Neutral grey background; no text.

Empty location plate: Mossbell Roof Station, tiled roof, low curved wall, stair entrance far left, round glass rain gauge on a waist-high plinth at right. Pale grey sky and soft upper-left light. Show the walking route. No people.

S02 start key frame: one medium shot, Tavi screen left beginning to lift a blue handleless cup near centre; one drop above it; gauge screen right with its single light red. Use the sheets for design and geography. No panels or studio backdrop.

Repair: change only the gauge light from green to red. Preserve Tavi, cup, drop, camera, composition, pencil texture and illumination exactly.

All examples describe original assets yet to be generated. No images, prices or approvals are claimed.
