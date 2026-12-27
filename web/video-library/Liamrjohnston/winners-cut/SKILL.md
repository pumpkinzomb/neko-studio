---
name: winners-cut
description: Make an original AI short film with Kling 4.5 on Higgsfield, using the prompt system of the winners of Higgsfield's $1M Talent Contest. Use when someone asks to make an AI film.
---
# Winners Cut

Use the templates in this skill folder as working documents. The viewer supplies an idea, or asks you to choose, and a total credit budget once. You own the creative and production choices after authorization. Do not turn the templates into a questionnaire or ask for routine shot approvals.


## 0. Make sure Higgsfield is connected

Look for the Higgsfield tools (for example a models search and a video generation tool). If they are missing, stop and walk the user through connecting, then wait until the tools appear:

- **Claude (web or desktop):** open https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Higgsfield&connectorUrl=https%3A%2F%2Fmcp.higgsfield.ai%2Fmcp or go to Settings, Connectors, Add custom connector. Name: Higgsfield. URL: `https://mcp.higgsfield.ai/mcp`. Click Connect and sign in to Higgsfield.
- **Claude Code:** run `claude mcp add --transport http higgsfield https://mcp.higgsfield.ai/mcp`, then type `/mcp`, pick higgsfield and sign in.
- A paid Higgsfield plan is needed. Every generation uses Higgsfield credits.

Once connected, search the models for Kling 4.5 Preview and confirm it is available before planning.

Read [winners/annotated-prompts.md](winners/annotated-prompts.md) before writing any prompt. The full prompt history of each winner is in [winners/prompts](winners/prompts/README.md).

## 1. Prepare one authorization

Inspect the connected Higgsfield tool descriptions, account identity, model availability, pricing and credit balance. Discover the actual tool schema. Never invent tool names, input fields, prices, asset IDs or completed results.

Required video model: Kling 4.5 Preview, MCP ID `kling_4_5_preview`. Intended controls: 3 to 45 seconds, multiple shots in one generation, native sound, start image as the first frame, 480p Draft Mode and 1080p final output. Preserve the chosen style, including hand-drawn 2D. Verify each control and allowed duration before using it. Record how the connector exposes start/end images, additional image references, audio references, edit tools, job status and downloads. An absent optional field is omitted. If required video controls are unavailable, finish the free planning work and report the generation blocker.

If the idea is absent, write three one-sentence original pitches and pick one based on visible action, few assets and budget fit. Do not wait for a creative selection. Default to one character, one location, one prop, minimal dialogue and a short film whose final length fits verified costs. Fill the brief and a concrete costed plan before requesting authorization.

Present this once, filled in:

> Account: [verified account]. Film: [selected idea and length]. Total credit cap: [B]. Planned costs: [references, drafts, repairs, 1080p keepers, any billed assembly]. Maximum attempts: [bounded plan]. I will make the creative choices, generate and repair within this cap, review every result and assemble locally. No purchases, top-ups, subscriptions, publishing, uploads or contest entry are included. Approve this account and total budget for the whole production?

Only an explicit yes to this scope starts paid work. An idea or proposed budget alone is not approval. If the viewer already supplied explicit authorization of this named account, cap and scope in the current project, record it and continue. Never ask again for routine in-scope generations. Do not change the account, raise the cap or buy credits.

## 2. Keep a ledger that prevents overspending

Create project records outside this template repo: brief, asset manifest, scene maps, prompts, ledger, review notes, edit plan and final report. Persist them after each step so a restart can resume without duplicate calls. Use one paid job at a time.

Ledger columns:

| Request ID | Stage/scene | Account/model | Prompt version and input assets | Duration/mode | Quoted maximum cost | State | Actual debit | Output ID | Review |
| --- | --- | --- | --- | --- | ---: | --- | ---: | --- | --- |

Record the authorization text and time, initial balance, cap B, every image batch, draft, correction, failed or cancelled charge, final render and any billed export. Count the entire batch. Use request receipts or billing records, not guessed unit costs. Balance checks also prevent overspending if other activity uses the account.

Before each paid call calculate:

- S = settled project charges.
- P = maximum reserved cost of submitted jobs whose billing is unresolved.
- R = verified cost reserved to finish remaining essential references, first drafts, 1080p keepers and any billed assembly.
- C = the maximum charge for this next call.
- Require S + P + C + R <= B, with the next call removed from R if it was already included there.

Confirm sufficient available account credits too. Before submitting, move C into P and save the request. On settlement, replace that reservation with its actual charge. If a timeout leaves status unclear, look up the existing request; never blindly submit it again. Keep its reservation until the charge is resolved. A failure or cancellation is not free unless confirmed.

Do not generate when C is unknown or unbounded. Stop paid work and report the missing price. Keep a finite repair allocation and maximum attempts per scene based on verified costs. Before optional repairs, protect the completion reserve. If costs rise or a scene cannot pass within its allocation, simplify using existing assets when that fits the brief; otherwise stop and report partial delivery. Never spend a final-render reserve chasing another draft.

## 3. Build and lock the brief and references

Before writing any prompt, read [winners/annotated-prompts.md](winners/annotated-prompts.md), then skim the full prompt history of the winner closest to the viewer's style in [winners/prompts](winners/prompts/README.md) (10,000 Hours for anime and hand-drawn, ANTHROPY or the third-place film for live-action drama, Googly for stop-motion or playful). Copy their structure, never their characters, designs or story.

Complete [story-brief.md](templates/story-brief.md). Choose original characters, setting, props, story turn, duration, aspect ratio, style, colour meanings and sound. Never use known fictional characters, existing film designs, logos or brands in new examples or assets.

Use [image-prompt.md](templates/image-prompt.md) and [reference-sheets.md](templates/reference-sheets.md). Pick an available image model, record its real ID and cost, then generate:

1. Consistent character and creature views, with wardrobe, face, silhouette and expressions.
2. Recurring prop details with fixed dimensions, material, colour and ownership.
3. Empty location plates with entrances, landmarks, distances, light and fixed geography.
4. One shot-specific opening key frame for every video scene.

Separate design sheets from shot composition. A multi-panel sheet never becomes a scene's first frame. Use it to compose a single, clean key frame. Plain studio backgrounds belong only to sheets.

Inspect each actual image against the written locks and other views. Repair one fault at a time using CHANGE ONLY and PRESERVE EXACTLY. Record rejected and selected versions with asset IDs and reasons. Lock the passing versions yourself; this is agent review, not a claim of viewer approval.

Write each speaker's fixed voice description once. Copy it word for word into later prompts. Use an authorized audio reference only if the connector supports it. Text alone cannot guarantee an identical voice, so listen for drift. Record "No voice" for silent subjects.

Reuse service-native assets where supported. A separate upload, including sending local references to a service or transferring the finished film, requires approval of that exact item and destination. Budget authorization alone does not authorize uploads. Never evade that limit by using a public hosting link.

## 4. Plan the scenes and compile every prompt

Fill [scene-map.md](templates/scene-map.md). Write a visible purpose, exact incoming/outgoing state, start-image asset, spatial rules, complete timed beats and sound. Lock screen left/right, eyelines, actor-relative left/right, object hands, counts, costume and light direction. A cut may change angle without reversing geography.

Compile [video-prompt.md](templates/video-prompt.md) into a full prompt for every scene. Include reference roles, LOOK, camera rule, world/colour rule, characters, blocking, continuity, fixed voices, sound and timed shots. Choose relevant negatives, not an indiscriminate list. Copy locked sections rather than paraphrasing them.

Seedance's `<<<image_N>>>`, `<<<video_1>>>` and `<<<audio_1>>>` are historical syntax. Do not assume Kling recognizes them. The real start-image input sets the first frame. Additional references and end images are used only if the connector exposes them. Without extra references, bake required design and layout into the start image and state the rules in text. Never imply that a text label attached an asset.

For continuity, inspect the prior keeper's end state and use it to compose the next opening. Carry wardrobe, pose, props, spatial direction, light and sound, while avoiding replayed action. Do not assume a previous-video input exists.

Before submitting: every placeholder is resolved; all asset IDs exist; duration is 3-45 seconds and supported; timed beats start at zero, have no gaps or overlaps, and end at the request duration; dialogue fits; camera rules agree; the first frame matches the opening. Shorten or split overloaded scenes within the budget.

## 5. Generate, inspect and repair

For each scene, run the ledger check, submit 480p Draft Mode through the discovered tool, record the job ID and wait for its terminal result. Confirm the returned model, mode and assets.

Watch the entire draft with sound using an available inspection tool. Review against the selected sheets and the scene map: identity, anatomy, clothing, prop shape, scale, style, geography, action, timing, colour, camera, voice and exact dialogue. Inspect the opening, cuts and final state. A successful API response is not a passed review. If full visual or audio inspection is unavailable, label the scene unreviewed and stop dependent final rendering.

Choose the most important failing property. Write a fix-only-one-thing edit prompt with the prior result as the target and an explicit preserve list. Use a genuine edit tool only when exposed. Otherwise rerun the original generation with one targeted text or key-frame correction, retaining all other inputs. Label this a reroll, not a guaranteed selective edit. Version both prompt and reference changes. Recheck the whole output for regressions.

Stop retries at the scene's attempt limit or whenever the ledger check fails. Keep the best passing draft. Re-render that keeper at 1080p using a supported re-render or upscale path; if only a new generation is supported, label it honestly and preserve the prompt, references and any supported seed. Do not invent a seed or assume identical motion.

Watch every 1080p result again with sound. It must pass the same checks and match adjacent scenes. Use the reserved final-repair allocation if needed. Do not label an unresolved defect accepted by the viewer.

## 6. Assemble and deliver

Use an available local editor to assemble passing 1080p keepers in story order. Trim pauses, preserve match action and sound bridges, balance levels and add subtitles from the actual final speech if the brief calls for them. Do not generate text into images just to obtain captions.

Watch the assembled film and exported file end to end with sound. Check story clarity, continuity, export dimensions, duration, sound, subtitles, missing media and unwanted marks. Save the export, ordered takes, exact prompts, references, edit instructions, review record and final credit ledger. Do not copy any winner's video into the film.

If assembly or export tools are unavailable, return ordered takes and an edit plan, clearly labelled unfinished. Never claim a finished film from prompts, queued jobs, thumbnails or unreviewed clips.

Report local artifact paths, finished/not-finished checklist, selected takes, review evidence, spent/reserved/remaining credits, attempts, known gaps and any single blocking requirement. No publishing, upload, scheduling, sharing or contest entry is automatic. Prepare such an action only if requested, then show the exact item, account, recipient or destination, timing and visibility terms and wait for its specific approval.
