Compile a Kling video prompt from locked references, a real start image and a complete timed scene map.

# Video prompt

The blocks below are prompt text, not API field names. Fill them completely. Separately map account, model, duration, aspect ratio, resolution, Draft Mode, sound and real assets to fields exposed by the connector. Never invent a parameter.

Use `kling_4_5_preview`, 3-45 seconds, native sound, 480p Draft Mode first and 1080p for the keeper, subject to verified controls. A generation can include several shots. The actual start image is the first frame. End images, extra references and audio references are optional only when exposed.

The winners' `<<<image_N>>>` syntax belongs to their Seedance prompts. The labels below do not attach assets or promise Kling understands reference tokens.

## Fillable text

```text
SCENE [ID]: [purpose]. [DURATION] seconds. [One continuous take / number of shots and cut type].

REFERENCE ROLES
Start image: the exact first frame, including [composition, pose, light].
[Character asset/name]: identity, proportions and wardrobe only.
[Location asset/name]: geography and light sources only.
[Prop asset/name]: shape, material and scale only.
[Style asset/name]: linework or material treatment only.
Do not reproduce reference-sheet panels or studio backgrounds.
[End image: intended final state, only when actually supplied.]
[If extra assets cannot be attached: say these are design rules embodied in the start image.]

LOOK
[Copy the fixed style block. For photographed looks: stock character,
lens behavior, grain, light, contrast and focus. For drawn looks:
line quality, shading, palette, texture, animation cadence and perspective.]
[Source and direction of light; what must not change.]

CAMERA RULE
[One global rule appropriate to this scene.]
NEVER [specific unwanted movement, axis crossing or unwanted cut].
[Explicit per-shot exceptions, if any. Remove contradictions.]

WORLD AND COLOUR RULE
[Material world, anatomy, scale, physics and count.]
[Which colours belong to which subjects; when a colour may change.]
[No added subjects, text, logos or decorative elements.]

CHARACTERS AND BLOCKING
[Identity and costume locks.]
[Screen positions, foreground/background, eyelines and travel direction.]
[Actor-relative hand/side, distances, prop ownership.]
[Who stays still, silent or out of frame.]

CONTINUITY
Before this scene: [observed previous state].
Begin with [new action or cut]; do not replay [completed action].
End with [precise pose, object state, light and sound].

VOICE AND SOUND
[Speaker]: [fixed voice wording copied exactly].
[Audio asset only if actually supplied through a supported field.]
Dialogue language: [language]. [Speaking versus internal narration.]
[Exact ambience, effects and music policy.]
[One speaker at a time; listener mouth closed, if relevant.]
[Sound bridge to the next scene.]

TIMED SHOT LIST
0-[x]s | Shot 1
Camera: [size, angle, movement, focus].
Action: [subject, clear verb, change].
Blocking/light: [positions and motivated light].
Dialogue: [speaker, exact words and speaking interval, or none].
Sound: [specific effects and ambience].

[x]-[DURATION]s | Shot 2
[Repeat those fields. Hard cut or continuous movement stated explicitly.]

CRITICAL CHECKS
[Three to five scene-specific failures to catch during review.]
```

## Original example: S02, The Last Drop

Start image: reviewed medium composition of Tavi left, blue cup at centre, red gauge right. Character sheet supplies design only; roof plate supplies geography only. These extra sheets are not implied attachments.

LOOK: soft pencil lines, flat colour, visible paper texture, soft upper-left light. CAMERA RULE: locked camera within each shot; one hard cut at 3s. NEVER cross the Tavi-to-gauge axis.

WORLD AND COLOUR: one adult keeper, one cup, one drop, one gauge. Blue signals care. The gauge stays red for all six seconds. No text or logos. Preserve the amber coat and blue scarf.

CONTINUITY: Tavi has noticed the drop. Begin with the catch. End with the cup upright in the right hand, ready to pour.

VOICE: "Soft mid-range adult voice, warm and slightly breathy, unhurried pace, clear English." Native sound: wind and one plink; no music.

0-3s: locked medium shot. Tavi lifts the cup under one falling drop. It lands inside. Gauge stays screen right.
3-6s: hard cut closer on the same side. Tavi looks toward the gauge and says at 3-5s, "One drop is enough." Wind continues.

Check: unchanged face and cup, a visible catch, red light throughout, correct line and voice. Resolve the real start-image ID and supported request fields before generation.

## Focused repair

Target [failed output ID, timestamp]. CHANGE ONLY [one observed fault and desired correction]. PRESERVE EXACTLY [identity, reference inputs, camera, blocking, timing, colour, voice and every correct action].

Use an exposed edit tool if available. Otherwise insert the correction into the original full prompt and reroll with the same supported inputs. Record which method was used. Review the whole new result; a narrow instruction cannot guarantee a narrow change.
