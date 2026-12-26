# Neko Studio MCP bridge

Local stdio MCP server that forwards to the Neko Studio MCP endpoint
(`https://nekostudio.app/mcp`, or `http://localhost:4174/mcp` for a local account server; the
account is the one you approve in the browser). The bridge does the OAuth login, refreshes
the one-hour access token and stores the credentials, so clients that only run
stdio servers (Neko Agent / Paseo `daemon.commonMcpServers`, Claude Code, Codex)
can use Studio. Node 22 or newer, no dependencies, no build step.

## Project sources before the first edit

After enabling local projects, restart the bridge and use the same account as the local renderer.
Bind or initialize the project folder once. Link, copy or move a source with `local_project_media`,
either in the native dialog or with `path`, an absolute path on this Mac. With `path` the connected
agent names the file, so enable local projects only for agents you trust with that. The bridge registers only the content ID; it never sends the absolute path
or video to Studio. Folder binding alone does not import all files. With the renderer running,
Studio can stream the registered originals locally before the first cut. The browser and MCP
share the project list via `media_list.linkedSources`, separate from uploaded media.

Linking is the consent to read: `local_source_scan`, `local_reference_match` (the original) and
`local_screening` (speech and dialogue) then find the file in the project folder by content hash
and open no dialog. An unbound project, a moved or changed file, or an unregistered ID falls back
to the native dialog. A reference edit is read the same way when it is itself linked and passed as
`reference_contentId`; otherwise it is selected there.

If `registered` is null, check that list before registering the returned ID with
`project_source_register`. Do not repeat the file operation. Older projects with no recorded
IDs need an initial link; an existing timeline continues to work without registration.

## Captions for a whole cut (optional, macOS)

`local_captions` takes a `project_id` and the saved `revision`. It listens to every clip nobody has
listened to yet, in windows of up to 24 seconds, and works for about 70 seconds per call so it stays
below the client's limit. `status: working` means call it again with the same arguments; finished
windows are cached on this Mac. The last call saves one new revision. Editing can go on in the meantime:
each line lands where the cut shows that footage by then, and lines that were deleted or silenced stay out.
When the idea sheet asks for captions only where needed, or none, the lines are kept as source notes instead
and nothing is put up; the reply says so and how to put chosen ones up. Existing captions keep their
words. Doubtful lines carry a reason and stay visible in the picture as usual.

Sound and pictures stay on this Mac; the recognised words, their times and confidence go to Studio.
It needs the same setup as dialogue mode below. On-screen text is read with macOS Vision when the
Swift tools are installed, otherwise that check is reported as not done.

To listen again to the doubtful lines only, use `local_screening` with `mode: dialogue` and
`flagged: true` (a larger cached model is preferred), then pass its `caption_check` to
`timeline_read`. Lines heard the same way come back as
`settled`, ready to send with `timeline_edit` `caption_direct` to clear their marks. A clearly pronounced mishearing gets no mark.

A pass stops when its call has run long enough and goes on from there in the next one; finished windows
are kept on this Mac until the whole cut is done. When the text in the picture cannot be read this time,
the words are saved anyway and the clip remembers it, so a later call reads only the pictures.

Blind mode: after a call with `blind_source: true` the bridge adds it to every later call for that project
on this connection, also for a helper on the same one and for calls sent at the same time.
`blind_source: false` on any call ends it. Tools are closed in blind mode unless they are named as open:
Studio's in `web/blind-mode.mjs`, the local ones in `local-blind.mjs`. A test fails when a new tool is in neither
list. Finished films stay out of sight wherever they lie: a file called `cut-…` or `final_video…`, and on this
Mac everything in the project's `Exports` folder. Give raw footage another name.

Update the server before the bridge. With an older server the bridge does not offer `local_captions` and
does not keep blind mode.

Local tools answer a failure with a safe category and what to change, never a path on this Mac, and
every result has `elapsed_ms`.

## Local screening (optional, macOS)

With local projects enabled and a restarted bridge, local_screening reads
the current timeline revision before reading any file. Frame and blind_viewer modes use the newest
render made on this Mac from exactly that revision, without a dialog, after checking its bytes
against the record the renderer kept. The result names it under `export`: name, revision,
completion time, format and whether it is a preview. A native file picker opens when there is no
such render: it was made before revisions were recorded (update Studio and the renderer, then
render again), from unsaved edits, another revision or a range only, with another soundtrack, or
the file was moved or changed. Exports downloaded from the server are not recorded either.
Frame mode returns
up to six stills from the composite to the connected agent. Without `export` in the result, check
that it is the right render; selecting a file is not revision proof. Requires ffmpeg on PATH.

For speech and dialogue, language defaults to auto per recognition window.
Pass a Whisper code (e.g. ko, en, ja, zh, es) for short clips or known languages.
This is transcription, not translation or within-sentence language switching.
Speech windows report sourceStartMs, detected language and alignment method.
Production uses ASR word estimates; no WhisperX, PyTorch or CTC model is
required. Developer-only A/B checks use python -m tools.compare_speech
with a local CTC model and a separate environment, never the MCP process.

Use local_screening mode speech with revision and clip_id even when cues are empty.
Follow speech_review.nextOffsetMs as offset_ms until null (72 source seconds per page).
speech_review.dialogueReview includes gaps (including VAD without words),
textChecks and directionChecks for listening, and optional caption_direct lines
for timing only. Review each with context; never copy a candidate as a quote.
Phrases and recheck times are clip-relative milliseconds; set include_words to true
for detailed estimates. ASR gaps are not proof of silence, and overlapping cues
do not prove a text match. Listen before editing. Only the agent receives the
transcript from this tool; it does not upload media or change the timeline.
Set NEKO_SPEECH_MODEL to a locally cached small (default), medium, large-v3 or
turbo model. Both speech and dialogue run offline after setup.

Dialogue mode requires uv, Python 3.12, ffmpeg and a one-time local model download:
```sh
uv run --no-project --python 3.12 --with faster-whisper python -c 'from faster_whisper import WhisperModel; WhisperModel("small",device="cpu",compute_type="int8")'
```
Inference runs offline against the selected matching original. Pass the returned
caption_check to timeline_read. Empty heard means unresolved, not silence. Never
auto-rewrite speech. For bulk work pipe timeline_read full JSON to
`uv run --offline --no-project --python 3.12 --with faster-whisper python -m agent_runtime.dialogue_review original.mp4`
from the repository root; each output line is a separate comparison batch.
Originals stay local. Selected frames and transcripts are visible to the calling
agent; comparison sends the selected transcript to Studio.

## 한국어

### 연결

```bash
node /path/to/integrations/neko-studio-mcp-bridge/bridge.mjs login --url https://nekostudio.app/mcp --open
```

출력된 주소를 Studio에 로그인된 브라우저에서 열고 **승인**하면 끝나요. 브라우저가
이 컴퓨터의 `127.0.0.1` 임시 포트로 돌아오며, 자격 증명은
`~/.config/neko-studio-mcp/credentials.json`(권한 0600, 폴더 0700)에 저장돼요.
기기 이름은 Studio › 설정 › MCP 연결에 "Neko Agent (Paseo)"로 표시돼요.

- `bridge.mjs status` — 연결 상태 확인(서버에 ping)
- `bridge.mjs logout` — 서버에서 연결을 해제하고 파일 삭제
- 연결이 해제되었거나 30일 동안 쓰지 않으면 도구 호출이 "login을 다시 실행하세요"
  오류를 돌려줘요. 그때 `login`을 다시 실행하세요.

### Neko Agent(Paseo) 설정

`daemon.commonMcpServers`에 아래 항목을 넣으면 모든 에이전트(Claude, Codex)가
같은 자격 증명을 함께 써요. 여러 에이전트가 동시에 갱신해도 파일 잠금으로 한 번만
갱신하므로 연결이 끊기지 않아요.

## English

### Connect

```bash
node /path/to/integrations/neko-studio-mcp-bridge/bridge.mjs login --url https://nekostudio.app/mcp --open
```

Open the printed URL in a browser signed in to Studio and approve. The browser
returns to a temporary port on `127.0.0.1`; the credentials go to
`~/.config/neko-studio-mcp/credentials.json` (mode 0600, directory 0700). The
device shows as "Neko Agent (Paseo)" in Studio › Settings › MCP connections.
Without `--open` the URL is only printed, so you can open it on any browser of
this computer.

- `bridge.mjs status` checks the connection (pings the server).
- `bridge.mjs logout` revokes the connection and deletes the file.
- When the connection is revoked or unused for 30 days, tool calls return a
  JSON-RPC error (code `-32001`, `data.reauth: true`) telling you to run
  `login` again.

| Setting | Default |
| --- | --- |
| `NEKO_STUDIO_MCP_CREDENTIALS` | `~/.config/neko-studio-mcp/credentials.json` |
| `NEKO_STUDIO_MCP_URL` | the URL stored at `login --url` |

## `daemon.commonMcpServers`

```json
{
  "daemon": {
    "commonMcpServers": {
      "neko-studio": {
        "type": "stdio",
        "command": "/opt/homebrew/bin/node",
        "args": ["/absolute/path/to/integrations/neko-studio-mcp-bridge/bridge.mjs", "serve"],
        "env": {}
      }
    }
  }
}
```

Log in once before agents start using it. `env` can set
`NEKO_STUDIO_MCP_CREDENTIALS` to use a non-default credential file.

Other clients:

```bash
claude mcp add --transport stdio neko-studio -- node /absolute/path/to/bridge.mjs serve
codex mcp add neko-studio -- node /absolute/path/to/bridge.mjs serve
```

## How it works

- `serve` reads newline-delimited JSON-RPC on stdin and POSTs each message to
  `/mcp` with `Authorization: Bearer`, sending `MCP-Protocol-Version` after
  `initialize`. Notifications (HTTP 202) write nothing. stdout carries JSON-RPC
  only; logs go to stderr and never contain tokens. Batches are rejected.
- The access token is refreshed when less than a minute is left, and on a
  `401 invalid_token` the request is retried once after a refresh.
- Studio rotates refresh tokens and revokes the whole device when an old one is
  presented again. Every agent runs its own `serve` process on the same file, so
  a refresh happens only while holding `credentials.json.lock` (created with
  `O_EXCL`, broken after 45 s if its holder died). After taking the lock the
  bridge re-reads the file; if another process already refreshed, it uses those
  tokens. The file is written to a temp file and renamed.
- A rejected refresh drops the tokens from the file and records why, so no
  process presents the dead refresh token again.
- If a process is killed after Studio rotated the token but before the new pair
  was written, the device is lost and needs `login` again.

## Domain change

Credentials are bound to one MCP URL (the OAuth `resource`). When Studio moves
from per-account hosts to a single domain, the old tokens stop working there:
run `login --url <new URL>` again. The new login replaces the file and revokes
the previous connection if the old host still answers; otherwise remove the old
device in Studio settings. If
`NEKO_STUDIO_MCP_URL` points to a URL other than the one in the credentials,
tool calls return the login error instead of sending the token elsewhere.

## Tests

```bash
cd web && npm ci --ignore-scripts   # the tests run a real web/accounts.mjs
cd ../integrations/neko-studio-mcp-bridge && node --test test/bridge.test.mjs
```
