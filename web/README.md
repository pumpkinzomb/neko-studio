# ViMax Web

**Chat to Video** uses the ViMax agent loop by default. **Code to Video** uses the [Pi SDK](https://docs.pi.dev/latest/sdk) with the same project files, chat history and Web event stream.

The runtime and production build support Node.js 18 or newer. For the Web test suite (`npm test`), use Node.js 22 LTS or newer supported by Vitest.

New workspaces use OpenRouter for chat, images, video, embeddings and reranking. Set your keys in Settings or the environment. An existing private configuration is not migrated.

## Code to Video

Use Node.js 22.19 or newer and run `npm ci --include=optional` in `web`. For local rendering, the server needs Linux with unprivileged user namespaces, Bubblewrap, util-linux, FFmpeg (including ffprobe), Bash, Python 3 and optionally g++ for C++17. On Ubuntu, the packages are `bubblewrap util-linux ffmpeg python3 g++`. The worker does not fall back to running generated code directly on the host.

1. Select **Code to Video** above the conversation. Choose an OpenAI-compatible chat model with vision and tool calling. For image generation, configure an image model that accepts references. No video API key is needed.
2. Upload assets with **+**, reuse existing project files, or ask Pi to create new ones. For example: “Use my two uploaded stills to make a six-second dissolve with a slow camera push. Render locally and check the frames. Do not generate new images.”
3. Open **Artifacts → Storyboard** to review the cast, references, and each shot alongside its description. **Story** shows the screenplay and any saved drafts. **Files** contains the movie and source code. Ask for changes in the same project.

Pi can use ViMax's planning tools as a starting point, revise or replace individual steps, or write the entire plan itself. Every film still has a screenplay, a cast list (empty for scenes without characters), references for visible characters, and a storyboard. Pi renders individual shots before assembling the final cut. Shots can combine model images, uploaded assets, and code. Without a keyframe, the storyboard shows a still from the clip.

Each image model call requests one image. Set `VIMAX_EXPERIMENTAL_MAX_IMAGES` to limit calls per turn (default `4`, `0` disables the image model). Code-generated images still work at zero. Chat, planning and image requests use the configured providers and can incur charges.

Pi saves its files under `experimental/`. Renderer programs run offline with the project mounted read-only. They can use `/tmp` for scratch space and write one PNG to `/out/image.png` or one MP4 to `/out/video.mp4`. Direct SVG rendering requires FFmpeg with librsvg. ViMax verifies each movie and returns metadata and three frames to Pi. The final movie is `experimental/final_video.mp4`; the standard workflow's files are unchanged.

## Workspace

Open **Artifacts** at the top right of the workspace. **Story** shows expandable narrative text, including the screenplay and any novel synopsis. In **Storyboard**, select a tile in the project overview to jump to its shot. The cast and their portraits follow the overview, then the shots from every scene in order. Dots mark a keyframe or clip currently being generated. **Files** includes project documents, uploads and renders. In **Chat to Video**, **Shot Graph** maps camera dependencies and selected frame references. Use the expand arrows for a full-window view.

The **Skills** switch in the composer enables optional [prompt skills](../integrations/README.md#prompt-skills) for future turns across workspace chats. Use the chevron to browse without enabling them.

Open a shot description or frame prompt and choose **Edit** to change its text. Saving does not start a render. **Regenerate** under a keyframe or clip replaces just that asset after generation succeeds; other shots and previously exported movies are unchanged.

From the `ViMax` repository root, create the private local agent configuration once:

```bash
cp configs/agent.example.yaml configs/agent.local.yaml
```

```bash
cd web
npm install
npm run dev
```

Or from the repository root:

```bash
./vimax web
```

The default address is `http://127.0.0.1:4173`. Override it with `VIMAX_WEB_HOST` and `VIMAX_WEB_PORT`.

One project can run a prompt at a time. While it plans or renders, you can browse other projects and play their videos. Return to the running project or reload the page to see its current progress without resending your prompt. Live progress is kept by the Web server; restarting the server is not the same as reloading the browser.

In the chat composer, **Models** changes the LLM, image model, or video model for the workspace between turns. Select a preset for the configured endpoint or enter a custom model ID. These changes use the same private configuration as Settings and do not change provider URLs or keys. An environment-controlled model is read-only here.

Use **+** to upload local files to the current project. While a turn is running, type a correction and press Enter to steer the same turn; Shift+Enter adds a line break. The agent uses the new instruction at its next decision point. A tool already running is not restarted. The pause button stops the local agent; it cannot recall a job already accepted by an external provider.

Next to **Models**, choose the aspect ratio for the project's keyframes and video clips. The choice is saved when you send a message. The menu lists formats shared by the image and video adapters; unlisted combinations keep the original 16:9 default. Once a project has rendered media, start a new project to use a different format. Character reference sheets keep their own layout.

Drag the inner edge of either sidebar to resize it. Each width is remembered in this browser. Double-click an edge to reset it, or focus it and use the arrow keys.

Production mode:

```bash
cd web
npm run build
cd ..
./vimax web start
```

Agent credentials continue to come from ViMax environment variables or `configs/agent.local.yaml`.

## AI director

In the **Shot planner**, open **AI director**, describe the shot in one line and pick the answer language. The genre and length come from the editor. **Ask AI director** shows what will be sent (only the idea, genre, length and language) and to which model and host before it calls the configured LLM. The call can be billed by your provider. It is one chat completion without tools or retries; it never generates images or video. `VIMAX_DIRECTOR_TIMEOUT_MS` sets the timeout (default 90 seconds).

Without an LLM, use **Copy brief**, paste it into any chat agent and paste its JSON answer under **Paste result**. Both routes go through the same strict check: known fields only, length limits, and moments that run from 0 to the shot length without gaps. A passing answer appears as a read-only candidate with the selected MAGI or Seedance layout. The editor changes only when you choose **Apply to editor**, and **Undo** restores the previous content. Applying never saves the draft.

## Full production

Choose **Plan a full production** on the welcome screen, or the **Production** tab in the Shot planner. Enter an idea for the whole work, its type (film, animation or commercial), the total length (5–300 seconds) and the answer language. The result has a synopsis, a fixed look and fixed characters, and ordered scenes with timed shots (camera, action, sound).

**Plan with AI** uses the same `/api/director` route, confirmation and configured LLM as the AI director, with its own whole-work request and answer check. **Copy brief** and **Paste result** work without an LLM. The check accepts known fields only and enforces length limits, at most 12 scenes and 40 shots, and whole-second shots of 1–15 seconds that add up to exactly the total length. **Load sample** loads the local 74-second sample 《옆집의 바다》 (*The Sea Next Door*) through the same check, without a network call.

Review the candidate, then choose **Apply as new project**. Studio creates a project in the session index and saves the plan under its working directory. The planner closes and the selected project opens in the main workspace. Reopen it from Projects. An existing browser-only plan can be registered with **Create project** without replacing its original workspace. Select **Edit** on a shot for MAGI and Seedance previews, then **Save shot** to update the project's saved plan. Unsaved shot edits remain local to this browser.

### ViMax storyboard

Under the project title, **Build storyboard** turns the saved plan into ViMax storyboards, camera plans and shot descriptions under `production/vimax/` (`python -m agent_runtime.studio_board`). The build is offline. It suggests references from the plan and does not generate images or video. Studio checks the board state when the project opens and after each saved shot. It runs a build only when you click. After a shot edit the control shows the number of changed shots and **Update storyboard**. If the board files were changed outside the plan, it reports a conflict and leaves them as they are.

**Storyboard** and **Shot graph** open those tabs in Artifacts. The boards are read-only and have no generate or edit buttons. Edit shots in the Shot editor, then update the storyboard. The plan in `production/production.json` remains the source of truth. Board requests run one at a time with plan saves and are refused while a turn or shot action runs. The board tool runs without provider keys or other credentials in its environment.

### Captions and upload

In an applied production, use **Captions** to add shot-relative cues and preview them over a local video. Changing a saved shot's length shifts later cues. Captions remain local to this browser. Export them as SRT or WebVTT. These files are separate: previewing subtitles does not burn them into the MP4.

**Upload** accepts a finished MP4, not a plan or a subtitle file. See [channel setup](publishing/README.md) for private YouTube uploads and TikTok inbox drafts. Connections are optional and posting is never automatic.

### Local account preview (BYOK)
Use the managed studio-accounts service (http://localhost:4174, built web/dist).
The original single-user Studio on 4173 remains separate. Do not expose either to the internet.
It shows the same Google landing as production. Copy `web/.env.local.example` to
`web/.env.local` (chmod 600) for real Google sign-in; `accounts.mjs` loads it when
`NEKO_LOGIN_FILE` is unset and `NEKO_DOMAIN` is empty. `NEKO_DEV_LOGIN=1` adds a
password-free "개발용 로그인" button for the `dev-local` workspace; startup refuses it with
`NEKO_DOMAIN` or a non-loopback listener. Setup and Google Cloud origins:
[local Google login](../docs/local-google-login.ko.md). The legacy name/password page
(existing local password accounts) needs `NEKO_LOGIN_MODE=password`.
Each account uses its own name.localhost origin, short-lived server session, child process,
project files, and SQLite history under ~/.neko-studio/.vimax/accounts/<name>/work.
Browser-only preferences and unsaved drafts stay in that browser profile. Use separate
OS/browser profiles on shared computers. No existing projects or keys are imported.
Sign out in Settings. There is no password reset or vault recovery yet.

Password accounts use a password-derived AES-GCM vault, Google and dev accounts a key
derived from NEKO_LOGIN_MASTER (locally `.vimax/login-master.key` when unset), not the personal YAML. The AI director
requires the signed-in account's LLM connection and explicit BYOK request. Provider usage
is paid to the provider. Image/video credentials can be stored but are not wired to paid
generation here. Local shell agent and shot actions are disabled in this mode.
Local process separation is not a sandbox against an untrusted tenant or OS user.

### AI PD chat and MCP connections (account mode)
The project chat runs the server-side AI PD (`pd-chat.mjs`) with the account's LLM key and
an explicit BYOK header per message. It keeps a per-project log and rolling summary in
`work/.vimax/conversations.sqlite3`; the model gets only the summary, the last 12 turns and
the current timeline. Each edit is a new timeline revision; "이전 버전 복원" saves the older
revision again rather than rewriting history.

`https://<account>.<domain>/mcp` (stateless Streamable HTTP, JSON responses) is protected by
the account host's own OAuth 2.1 server (`oauth.mjs`), following the MCP authorization spec
2025-11-25: protected resource metadata at `/.well-known/oauth-protected-resource[/mcp]`,
server metadata at `/.well-known/oauth-authorization-server`, authorization code with PKCE
S256 only, `resource` bound to the account's `/mcp` URL, dynamic client registration for
public clients (https or loopback redirect URIs, exact match), and `/oauth/revoke`. Clients
connect by URL; the signed-in Studio session sees a consent page (scopes, project allowlist).
DCR client IDs are signed, not stored (`.vimax/mcp-client.key`), so registration never writes
to disk. Client ID metadata documents are not supported yet.

Each approval or manual token in Settings → "MCP 연결" is one device (grant) in
`accounts/<name>/mcp-auth.sqlite3`, outside the worker's home, storing only SHA-256 hashes.
TTLs are per grant type (`TOKEN_TTL_MS` in `mcp-auth-store.mjs`): OAuth access 1 hour, manual
access 7 days, refresh 30 days for both. Refresh rotates both tokens; reusing a rotated refresh
token revokes the device. There is no absolute lifetime cap. Every `/mcp` request re-reads the
grant, so "연결 해제" takes effect on the next call. Scopes are read and edit; `render` is
reserved and exposes no tools.
MCP and the chat call the same tool layer (`project-tools.mjs`), so they share revision checks
and data limits. Browser cookies are never accepted on `/mcp`, and nothing is proxied to
media, shell, generation or publishing routes. The stores sit behind small repository
objects (`conversation-store.mjs`, `mcp-auth-store.mjs`) for the planned PostgreSQL move.

Before enabling Studio-funded jobs, add a separate explicit payment source per job,
server-owned provider credentials, a versioned estimate, idempotent credit reservation,
settlement/release and audited purchase/refund records. Missing keys or provider failures
must never trigger a switch from BYOK to paid credits. No payment processing is active.
