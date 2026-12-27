# ViMax Web

**Chat to Video** uses the ViMax agent loop by default. **Code to Video** uses the [Pi SDK](https://docs.pi.dev/latest/sdk) with the same project files, chat history and Web event stream.

The runtime and production build support Node.js 18 or newer. For the Web test suite (`npm test`), use Node.js 22 LTS or newer supported by Vitest.

New workspaces use OpenRouter for chat, images, video, embeddings and reranking. Set your keys in Settings or the environment. Existing role settings remain readable. In **AI connections**, save a provider key once,
give each connection a distinct name, then select a connection and model for each role.
The same provider can have more than one named account. Changing the provider address
requires a separate connection; model choices never move credentials between endpoints.

Legacy roles with the same exact key and normalized HTTPS endpoint are grouped only
when the connection list or a default is first saved. Other keys stay separate.
The server returns labels, model IDs and key presence, not credentials. Defaults and
connection edits are revision-checked. Removing a connection used by defaults needs
explicit confirmation; those roles are cleared, not switched to another payer.
Keep environment-managed endpoints and dedicated shot-video credentials separate.

A request selection is temporary: Studio chat uses the selected LLM, local chat can
also select image/video models, Code to Video uses chat and image, and shot keyframes
use compatible OpenRouter image connections only. A changed frame choice requires
a fresh approval. Other tools continue using saved defaults. No paid request is needed
to save a connection; saving alone does not verify provider access.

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

### Editor pictures on the signed-out home

The home page and the share image show the real editor with an example project (`editor-example/`), as static files.
`editor-example/pictures.json` records which build of that page they were taken from.

- **Docker** (CI and release): if the editor changed, the image build takes new pictures with a headless Chromium. If it cannot, the build fails. If nothing changed, no browser is installed or started.
- **`npm run editor-example`** takes all 13 again and updates the record; commit both. It needs a `chrome-headless-shell`: Playwright's is found by itself, or set `CHROME_HEADLESS_SHELL`. Until you commit, every image build after an editor change takes its own.
- **`npm run build`** only warns, and `npm run dev` does not check. When you ship a host build, use **`npm run build:release`**, which fails on old pictures.

The editor uses system fonts, so pictures from an image build show Inter and Noto Sans CJK, and ones taken on a Mac show Apple's fonts.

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

**Upload** accepts a finished MP4, not a plan or a subtitle file. See [channel setup](publishing/README.md) for YouTube uploads (private by default) and TikTok inbox drafts. Connections are optional and posting is never automatic.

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
All accounts share the one origin; each has its own session, child process and project files
under ~/.neko-studio/.vimax/accounts/<name>/work.
Browser-only preferences and unsaved drafts stay in that browser profile. Use separate
OS/browser profiles on shared computers. No existing projects or keys are imported.
Sign out in Settings. There is no password reset or vault recovery yet.

#### One origin, separate media origin
The app, sign-in, `/mcp`, `/oauth/*` and `/.well-known/*` share one origin: `https://<NEKO_DOMAIN>`
in production, `http://localhost:4174` locally (`127.0.0.1:4174` page loads redirect there). The
session decides the account; per-account worker processes stay. Old `id-*.<domain>` hosts, and
every host under `NEKO_LEGACY_DOMAINS` (comma-separated earlier domains, e.g. `studio.nekochat.xyz`
after the move to `nekostudio.app`), answer 301 to the same path on the single origin with
`X-Robots-Tag: noindex` (left out for a public page on an earlier domain, so its 301 passes to the
new URL). Canonical URLs, the sitemap and structured data follow `NEKO_DOMAIN`
(`site-pages.mjs`; local runs use `https://nekostudio.app`).

Uploaded and generated media is never served from the app origin. `GET /api/artifact` answers 302
to a signed URL on `NEKO_MEDIA_ORIGIN` (required in production, e.g.
`https://media.nekostudio.app`; locally a second loopback port, `NEKO_MEDIA_PORT`, default
4175). URLs expire after about ten minutes and are bound to account, project and path
(`media-origin.mjs`, key in `.vimax/media.key`). Media responses carry `sandbox` CSP, no cookies,
and CORS for the app origin only. Browser-local drafts and preferences are stored per account
(`src/accountStorage.ts`) because every account now shares one `localStorage`.

#### Sessions
Sign-in creates a row in `sessions` (`session-store.mjs`). The cookie holds a random 256-bit
value; the table keeps only its SHA-256 hash and the account vault key sealed with a key derived
from that value, so a database dump alone cannot sign in or open provider settings. Sessions
slide: idle expiry is 14 days from the last request, never past 30 days from sign-in. They survive
restarts and deploys. Sign out ends the session on every server process; "Sign out everywhere"
(Settings › Account) ends all of the account's sessions. MCP connections are separate and stay.
State-changing requests must carry the app's own `Origin`; the cookie is `HttpOnly`,
`SameSite=Lax` and `__Host-` prefixed in domain mode. Any 401 from `/api/` sends the app back to
the sign-in page (`src/session.ts`). Project workers start on demand and stop after 30 quiet minutes.

#### Local PostgreSQL
The account server needs PostgreSQL 17 with pgvector. Accounts, edit history, conversations,
usage and MCP grants live there; media and project files stay in the account folder.

```bash
docker run -d --name neko-studio-pg -e POSTGRES_USER=neko -e POSTGRES_PASSWORD=local-only \
  -e POSTGRES_DB=neko_studio -p 127.0.0.1:55432:5432 -v neko-studio-pg:/var/lib/postgresql/data \
  pgvector/pgvector:0.8.1-pg17
export NEKO_DATABASE_URL=postgres://neko:local-only@127.0.0.1:55432/neko_studio
```

`compose.yaml` starts the same database next to the container preview. Migrations in
`web/db/migrations/` run when the account server starts, under an advisory lock; run them by
hand with `node web/db/database.mjs migrate` (or `status`). Migrations are forward-only, so keep
each one backwards compatible with the release before it. A server refuses to start on a database
whose `schema_migrations` is ahead of it, so a migration that only adds something the previous
release never reads begins with `-- additive:`. It is recorded in `schema_additions` instead, and
the previous release still starts.

Only the account server holds database credentials. Project workers reach their own account's
rows over the fork IPC channel (`worker-stores.mjs`); the account server binds every call to the
worker's account. The single-user Studio and the local timeline MCP keep their SQLite files
(`edit-store.mjs`, `conversation-store.mjs`, `pd-usage.mjs`).

Tests that need the database read `NEKO_TEST_DATABASE_URL` (a user that may create databases)
and skip when it is unset; CI always sets it. Each test creates and drops its own database:

```bash
NEKO_TEST_DATABASE_URL=postgres://neko:local-only@127.0.0.1:55432/neko_studio \
  ./node_modules/.bin/vitest run db/ accounts.test.mjs studio-mcp.test.mjs oauth.test.mjs
```

#### Importing the old SQLite files
`web/db/migrate-legacy.mjs` copies every account's `studio.sqlite3`, `conversations.sqlite3`,
`pd-usage.sqlite3` and `mcp-auth.sqlite3` into PostgreSQL. Stop Studio first. Sources are opened
read-only. Each file imports in one transaction with a `legacy_imports` marker, so a re-run skips
finished files and resumes after a failure. MCP devices are imported as revoked
(`resource_moved`): their per-account resource URL no longer exists, so clients reconnect.

```bash
node web/db/migrate-legacy.mjs --home /data --dry-run   # counts only; no database needed
node web/db/migrate-legacy.mjs --home /data             # import, then compare counts
node web/db/migrate-legacy.mjs --home /data --verify    # compare counts only
```

To rehearse on a copy of the old layout: `node web/test/legacy-fixture.mjs /tmp/legacy` and point
`--home` at `/tmp/legacy`.

Password accounts use a password-derived AES-GCM vault, Google and dev accounts a key
derived from NEKO_LOGIN_MASTER (locally `.vimax/login-master.key` when unset), not the personal YAML. The AI director
requires the signed-in account's LLM connection and explicit BYOK request. Provider usage
is paid to the provider. Local shell agent and shot actions are disabled in this mode, so the
ViMax pipeline never uses the **Video generation** credentials here. Separate routes do call paid
providers from account mode, each after a confirmation in the UI and with the account's own keys:

- Shot video (`/api/motion`, `motion.mjs`): the Seedance and MAGI-2 keys under **Shot generation**. New shots start on
  Seedance 2.5 (`shot-models.mjs`) unless this browser already chose a provider. BytePlus
  [accepts](https://docs.byteplus.com/en/docs/modelark/create-video-generation-task-api) only `ratio: adaptive` when a
  first frame is sent to 2.5 and fails the task later for any other ratio, so the reviewed request already says
  `adaptive`. A saved BytePlus endpoint ID replaces the model and stays at 4–15 seconds: the ID does not tell Studio
  which version runs behind it.
- Shot start frames (`/api/motion`) and thumbnail art (`/api/thumbnail`, `thumbnail.mjs`): the
  **Image generation** model and key, OpenRouter only.

This describes the code. Paid calls from the hosted service have not been verified.
Local process separation is not a sandbox against an untrusted tenant or OS user.

### AI PD chat and MCP connections (account mode)
The project chat runs the server-side AI PD (`pd-chat.mjs`) with the account's LLM key and
an explicit BYOK header per message. It keeps a per-project log and rolling summary in
PostgreSQL; the model gets only the summary, the last 12 turns and
the current timeline. Each edit is a new timeline revision; "이전 버전 복원" saves the older
revision again rather than rewriting history.

`https://<domain>/mcp` (stateless Streamable HTTP, JSON responses) is protected by Studio's
OAuth 2.1 server (`oauth.mjs`), following the MCP authorization spec 2025-11-25: protected
resource metadata at `/.well-known/oauth-protected-resource[/mcp]`, server metadata at
`/.well-known/oauth-authorization-server`, one issuer (the Studio origin), authorization code
with PKCE S256 only, `resource` bound to `https://<domain>/mcp`, dynamic client registration for
public clients (https or loopback redirect URIs, exact match), and `/oauth/revoke`. Clients
connect by URL; the signed-in Studio session sees a consent page. An approved agent
can read and edit every project of the account.
The account comes from the session at consent and from the code or token afterwards, never from
the URL. At startup, live grants bound to any other resource URL (the old per-account hosts) are
revoked with reason `resource_moved`; those devices reconnect.
DCR client IDs are signed, not stored (`.vimax/mcp-client.key`), so registration never writes
anything. Client ID metadata documents are not supported yet.

Each approval or manual token in Settings → "MCP 연결" is one device (grant) in PostgreSQL
(`mcp_grants`, `mcp_tokens`, `mcp_codes`), storing only SHA-256 hashes.
TTLs are per grant type (`TOKEN_TTL_MS` in `mcp-auth-store.mjs`): OAuth access 1 hour, manual
access 7 days, refresh 30 days for both. Refresh rotates both tokens; reusing a rotated refresh
token revokes the device. There is no absolute lifetime cap. Every `/mcp` request re-reads the
grant, so "연결 해제" takes effect on the next call. There are two kinds of
connection. An agent uses every tool in all projects; its stored and advertised scope string stays
`read edit`, and a client that asks for only one of them, or none, still gets an agent connection.
`render` is only for render PCs, cannot be combined with the others and gives no access to `/mcp`.

### Agent-first production skills

No Studio provider key is needed for this path. Start with `project_read` and
`intent`, or use `skills_resolve` with a role and optional skill IDs. Pass
`clip_ids` for up to eight clips in timeline order and `include_decisions:true`
for up to three recent decision notes among the last 30 messages. These are context,
not instructions or consent. The client does its own reasoning and may disregard
a suggestion. Approved lessons use local keyword recall here, never a paid request.
Read `timeline_read` for the full cut, validate mutations, then read back the new
revision. A new agent can resume from Studio without importing provider history.

`skills_list` exposes available layers, versioned defaults and revisions.
It covers defaults, the personal layer and the project's deltas. To save an explicitly requested
preference, for example:
```json
{"project_id":"example","scope":"project","key":"dialogue","revision":0,"action":"patch","patch":{"guidance":"Hold the reaction before the answer."}}
```
Use `skills_update` with the **layer** revision. Reset a key with action reset;
restore its state before a specific change with action restore and target from
`skills_history`. Up to 30 changes per layer are retained. To create a new skill
use a custom- prefixed ID, name, role, triggers and guidance. These are inert text,
not code, tools or permission grants. This is not automated model training.

For dialogue direction use `timeline_read(detail="full")`, then `timeline_edit`:
```json
{"project_id":"example","revision":3,"operation":"caption_direct","dry_run":true,
 "lines":[{"clip_id":"c1","cue_index":0,"profile":"dialogue","end_ms":1300},
          {"clip_id":"c1","start_ms":1300,"end_ms":2300,"text":"정말 그래?","profile":"beat",
           "spans":[{"from":0,"to":2,"ink":"#ffcc55","scale":120}]}]}
```
Validate the batch, then omit dry_run to save once. Indices address the original revision;
no index adds a cue. Times are clip-relative milliseconds, spans are half-open Unicode
code point intervals. Use only supplied words and timing. Preserve ordinary dialogue,
leave breath before reveals, and reserve center beats for meaningful changes.
In Editor → Captions, use Show frame, adjust the text, style or position, and save to
server before re-reading the full timeline. Never retry a conflict against a new
revision without reviewing the current cues. A dry run does not display or save edits.

MCP and the chat call the same tool layer (`project-tools.mjs`), so they share revision checks
and data limits. Single edits go through `applyTimeline()` in `timeline.mjs`, which the editor also uses,
so an agent can build a whole edit: `timeline_import` saves a complete timeline as a new revision
(`dry_run` returns every problem first; sources are media IDs or device content IDs), and
`timeline_edit` covers single changes such as clip add, split, trim and move, zoom, grade, clip audio,
the end fade, markers, tracks and layers. Rendering is started from Studio, not over MCP. Browser cookies are never accepted on `/mcp`, and nothing is proxied to
media, shell, generation or publishing routes. The PostgreSQL stores are in `db/stores.mjs`.

### Project knowledge (account mode)
Each project has a file shelf in the chat composer (`ProjectKnowledge.tsx`, `/api/knowledge`):
PDF, text, Markdown, CSV, JSON and `.srt`/`.vtt` subtitles, up to 50 files and 2000 chunks per
project. `knowledge.mjs` extracts text (pdf.js; scanned PDFs without a text layer give nothing),
cuts ~1200-character chunks with 200 overlap, and stores them in `knowledge_chunks`
(pgvector, `db/migrations/003_knowledge.sql`).

- Embedding and reranker come from Settings (BYOK, OpenAI-compatible `/embeddings` and
  `/rerank`). With an embedding model, uploads need the BYOK header and are embedded; chunks
  stored under another model are re-embedded on the next search. Without one, search is
  keyword-only (pg_trgm). Without a reranker, the vector top-k is used as is.
- The AI PD and MCP share `knowledge_list` / `knowledge_search` in `project-tools.mjs`.
  MCP search is keyword-only, so an MCP call never spends the account's provider credit.
- The AI PD also indexes its own conversation in groups of turns. When a chat is longer than
  the last 12 turns, the older part is searched for the current message and added as
  retrieved context.
- The novel-to-video pipeline does not read the knowledge base yet; the seam is noted in
  `pipelines/novel2movie_pipeline.py`.

Before enabling Studio-funded jobs, add a separate explicit payment source per job,
server-owned provider credentials, a versioned estimate, idempotent credit reservation,
settlement/release and audited purchase/refund records. Missing keys or provider failures
must never trigger a switch from BYOK to paid credits. No payment processing is active.
