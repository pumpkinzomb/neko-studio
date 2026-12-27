The agent maps each generation into timed beats and checks continuity before compiling its video prompt.

# Scene map

- Scene ID, purpose and prompt version: [ID, visible change, version]
- Duration and aspect ratio: [3-45 seconds, supported value, ratio]
- Model: Kling 4.5 Preview, `kling_4_5_preview`
- Draft/final path: [verified 480p Draft Mode and 1080p method]
- Start image: [real reviewed single-frame asset ID]
- Optional end image: [real asset and exposed field, or omit]
- Locked design/location assets and their roles: [IDs and limits]
- Previous keeper and observed end state: [ID, pose, hands, props, light, sound]
- Incoming state and opening cut: [continue action or new angle, no replay]
- Outgoing state: [exact handover to next scene]
- Blocking: [screen left/right, actor left/right, eyelines, movement, distances]
- World, LOOK, colour and camera locks: [copy fixed wording]
- Fixed voice per speaker: [copy exact string, supported audio reference if any]
- Sound policy: [dialogue language, ambience, effects, silence/music, subtitle plan]

| Time | Action and state change | Camera/cut | Screen positions and light | Exact dialogue and sound |
| --- | --- | --- | --- | --- |
| 0-[x]s | [one readable action] | [size, angle, one movement] | [explicit] | [speaker/window/line, ambience] |
| [x]-[end]s | [next action] | [explicit cut or continuous] | [preserve axis] | [sound bridge] |

## Preflight

- Beat coverage starts at zero, has no gaps or overlaps and ends at the requested duration.
- Opening matches the actual start image; optional end image agrees with the final beat.
- Dialogue fits its time window and speaker. Listener mouths stay closed when needed.
- Subject counts, proportions, props, palette and left/right remain consistent.
- Prompt duration, requested duration and intended edit duration agree.
- References are attached through real supported fields, not imaginary text tokens.
- Ledger check passes, including reserves for all unfinished essential work.

## Attempt record

| Attempt/job ID | Prompt/input version | Cost/reservation | Output | Observed fault | One repair | Result |
| --- | --- | ---: | --- | --- | --- | --- |
| [actual] | [actual] | [actual] | [asset] | [time and property] | [single change] | [pass/fail/unreviewed] |

- Chosen 480p draft and evidence: [full playback with sound]
- 1080p request and output: [actual method, cost, ID]
- 1080p review and adjacent-scene continuity: [observations]
- Assembly cut, sound bridge and subtitle timings: [use actual final output]
- Status: [planned / generated / reviewed / keeper / assembled]

## Original example: S02, The Last Drop

Six seconds, hand-drawn 9:16. Tavi is screen left, the red gauge at right. One blue cup and one drop. Continue after Tavi notices the falling rain; do not repeat the noticing action.

| Time | Action | Camera and blocking | Sound |
| --- | --- | --- | --- |
| 0-3s | Tavi lifts the cup; one drop lands inside. | Locked medium shot; cup near centre; gauge right. | Wind and one water plink. |
| 3-6s | Tavi looks toward the gauge. | Hard cut closer from the same side; no axis crossing. | At 3-5s: "One drop is enough." Wind continues. |

Voice: "Soft mid-range adult voice, warm and slightly breathy, unhurried pace, clear English."

End with the cup upright in Tavi's right hand. S03 opens closer with it poised over the gauge, whose light is still red. Actual start image, request, price and review are pending.
