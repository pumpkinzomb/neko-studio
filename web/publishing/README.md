# Channel upload

**Upload to a channel** below an applied production plan sends one finished local MP4 to YouTube, TikTok or Instagram. It is off until you configure a channel. Nothing is sent until you confirm the destination and title.

| Channel | What happens | Works with the local Studio |
| --- | --- | --- |
| Instagram | Publishes a Reel after explicit confirmation. Not a draft. | Requires HTTPS callback and Meta setup. |
| YouTube | Private by default. Review the connected channel, title, description, optional thumbnail and visibility before sending. | Yes |
| TikTok | Sends the video to the creator's TikTok **inbox** as a draft. You finish and post it in the TikTok app. Direct post is not implemented. | Only when the Studio is opened at a registered HTTPS address |

In personal mode (4173), sign-in uses each provider's OAuth web flow. The client secret stays in the server environment. Access tokens stay in the Web server's memory, bound to the browser that signed in by an HttpOnly cookie. They are never written to disk or sent to the browser. Restarting the server signs you out. **Disconnect** forgets the selected token. It requests provider revocation for the last YouTube/TikTok grant only, to avoid revoking sibling accounts. Remove Meta permissions separately.

Uploads are limited to `VIMAX_PUBLISH_MAX_BYTES` (default 256 MB, clamped to 1 MB–2 GB) and buffered in memory. TikTok uploads go as one chunk and are limited to 64 MB. One upload runs at a time.

## YouTube

1. In the Google Cloud console, create a project, enable **YouTube Data API v3** and configure the OAuth consent screen. While the app is in testing, add your Google account as a test user.
2. Create an OAuth client of type **Web application**. Add this authorized redirect URI, using the address you open the Studio at:

   ```text
   http://127.0.0.1:4173/api/publishing/youtube/callback
   ```

3. Start the Web server with:

   ```bash
   export VIMAX_YOUTUBE_CLIENT_ID='…apps.googleusercontent.com'
   export VIMAX_YOUTUBE_CLIENT_SECRET='…'
   export VIMAX_YOUTUBE_REDIRECT_URI='http://127.0.0.1:4173/api/publishing/youtube/callback'
   ```

The redirect must be a loopback address (`127.0.0.1`, `localhost` or `[::1]`) with exactly this path. Open the Studio at the same host and port; `localhost` and `127.0.0.1` count as different addresses. Otherwise the panel tells you which address to use.

Grant youtube.upload and youtube.readonly. Reconnect old sessions. Verify account checks the channel identity without posting. YouTube may restrict uploads to private; check the returned visibility. A thumbnail failure does not retry the video.

## TikTok

TikTok Login Kit for web only returns to a registered HTTPS redirect URI. The local Studio runs on plain HTTP, so TikTok stays unavailable by default and the panel shows manual steps instead: keep the MP4, upload it in the TikTok app or website, and post it yourself.

The Studio does not relay callbacks or expose itself to the internet. If you already serve the Studio over HTTPS at an address you control and registered with TikTok, you can enable inbox upload:

1. In the TikTok developer portal, add **Login Kit** and the **Content Posting API** to your app, request the `user.info.basic, video.upload` scope, and register this redirect URI with your HTTPS address:

   ```text
   https://studio.example.com/api/publishing/tiktok/callback
   ```

2. Start the Web server with:

   ```bash
   export VIMAX_TIKTOK_CLIENT_KEY='…'
   export VIMAX_TIKTOK_CLIENT_SECRET='…'
   export VIMAX_TIKTOK_REDIRECT_URI='https://studio.example.com/api/publishing/tiktok/callback'
   ```

Your TLS front end must pass the original `Host` header through. TikTok limits pending inbox drafts per account; finish or delete old drafts in the app if it refuses an upload.

## What the result means

- **YouTube**: the video ID, requested and returned visibility, thumbnail status and a Studio link. The video may still be processing.
- **TikTok**: a reference ID. The video is not posted; open the inbox notification in the TikTok app to finish.
- A failed upload shows the reason without provider details. If YouTube accepted the file but returned no video ID, check YouTube Studio before trying again.

## Tests

`publishing.test.mjs` and `src/publishing/publishCore.test.ts` run offline against a fake provider. They never call Google or TikTok.

## Production connection checklist (nekostudio.app)

Register separate publishing OAuth apps. Studio sign-in alone does not grant access
to the creator's channel. Use exact Web redirect URIs (no trailing slash):

| Provider | Redirect URI | Operator console |
| --- | --- | --- |
| Google | `https://nekostudio.app/api/publishing/youtube/callback` | [Google Auth Platform](https://console.cloud.google.com/auth/clients?project=neko-studio-518202) |
| Facebook Login for Business | `https://nekostudio.app/api/publishing/instagram/callback` | [Meta](https://developers.facebook.com/apps/) |
| TikTok Login Kit | `https://nekostudio.app/api/publishing/tiktok/callback` | [TikTok](https://developers.tiktok.com/apps/) |

1. Enable YouTube Data API v3 and YouTube Analytics API. Use only test accounts
   while provider approval is pending. For Meta and TikTok see scopes below.
2. Install the channel configuration outside the source tree as a private
   regular file owned by the Studio account (UID 10001 in the VM container).
   Preserve existing unrelated channel settings. Do not send keys in chat or
   expose them to the frontend, source control, logs or model tools.
3. Inside the Studio container run `node /app/web/publishing/preflight.mjs`
   or append one platform, e.g. `youtube`. Output is limited to platform names,
   status, expected callback paths and missing setting names. Exit 0: configuration
   present, 1: missing or invalid, 2: file/argument error. This local check does not
   contact providers or prove app approval, token validity or working login.
4. Restart through the normal release path after configuration changes. A callback
   without a matching state must be refused; it is not a sign-in test. Check
   offered channels, connect a tester with the provider, verify the destination,
   fetch a report and disconnect. Do not publish as part of this check.
   If a grant expires, the access token is removed and the account is marked for reconnection.
   Explicit disconnect or successful reauthorization clears it.

## Account service (4174)

Settings → Connected channels can link multiple destinations per platform per Studio account.
The account service encrypts the grant list per Studio account. Old single entries
remain readable. Explicit add and reconnect use the provider's immutable account ID
to deduplicate and rotate that grant's binding; reconnect refuses a different identity.
Never select by label, array position or a global active account. Send the selected
binding for verify, disconnect, metrics and upload. Multiple accounts have no implicit
destination. After changing accounts review the destination again. Uploaded media is
not deleted when a connection is removed. An expired grant loses its access token;
its account ID, display label and opaque binding identify the entry until reconnect or removal.

### TikTok Sandbox isolation

Only in account mode, set these **separate** names in the operator's private
channels.env for a single test user (never put test credentials in production slots):

    NEKO_TIKTOK_SANDBOX_ACCOUNT=<exact Studio account name from the signed-in /api/account response>
    NEKO_TIKTOK_SANDBOX_KEY=<Sandbox client key>
    NEKO_TIKTOK_SANDBOX_SECRET=<Sandbox client secret>
    NEKO_TIKTOK_SANDBOX_REDIRECT_URI=https://nekostudio.app/api/publishing/tiktok/callback

Run `node /app/web/publishing/preflight.mjs tiktok-sandbox` to check only these settings.
The tester must also be in TikTok's Sandbox target list. All other Studio
accounts use only the production settings, if configured. Sandbox grants are
stored separately; unlink them while in test mode before disabling the override.
Restart the gateway after operator changes. Never paste credentials into chat.

### Production credentials
Production → Upload uses that connection. Each transfer requires a separate confirmation.
The app owner configures OAuth apps; users authenticate with the provider, not with a model API key.
Keep secrets outside Git. Use process environment or copy the example below to
`~/.neko-studio/channels.env` (container: `/data/channels.env`) with mode 0600.
Restart studio-accounts after changes. Do not paste credentials into the browser or chat.

    VIMAX_YOUTUBE_CLIENT_ID=
    VIMAX_YOUTUBE_CLIENT_SECRET=
    VIMAX_YOUTUBE_REDIRECT_URI=http://127.0.0.1:4174/api/publishing/youtube/callback
    VIMAX_TIKTOK_CLIENT_KEY=
    VIMAX_TIKTOK_CLIENT_SECRET=
    VIMAX_TIKTOK_REDIRECT_URI=https://callbacks.example.org/api/publishing/tiktok/callback
    NEKO_META_APP_ID=
    NEKO_META_APP_SECRET=
    NEKO_META_CONFIG_ID=
    NEKO_META_VERSION=v27.0
    NEKO_INSTAGRAM_REDIRECT_URI=https://callbacks.example.org/api/publishing/instagram/callback

Use exact registered URIs. For TikTok and Meta the example host must be replaced by
a real HTTPS endpoint. Route ONLY the listed GET callback paths to the local account
gateway with original Host and query intact; disable query logging. Do not expose
the rest of the gateway. This preview redirects back to the initiating browser's
Studio origin (http://localhost:4174, or https://NEKO_DOMAIN) using a short-lived ticket bound to the session. Use the same browser on
the local machine, not a remote phone. State, channel, callback host, expiry and
session must match. No public callback service is created by this repository.

YouTube: web application, youtube.upload + youtube.readonly. TikTok: Login Kit + Content Posting,
user.info.basic + video.upload (inbox, not direct post). Meta: Facebook Login for Business configuration
with a user token and pages_show_list, pages_read_engagement, instagram_basic,
instagram_content_publish. Grant exactly one Page linked to a professional Instagram
account. Request the required app reviews before onboarding outside testers.
The server uploads the MP4 to Meta directly, waits for FINISHED and then issues
media_publish once. No automatic retry or background publication. Check the app
before retrying ambiguous results. Disconnecting Instagram only removes local access.

Tokens are encrypted per account in work/.vimax/channels.enc. YouTube offline and TikTok grants renew on use. The server stores rotated refresh tokens and retries a rejected read at most once. Uploads are never replayed. Meta exchanges the short user grant for a long-lived grant and keeps only the selected Page token. Reconnect after revocation, refresh expiry or a legacy grant without renewal credentials. No scheduling or multi-destination batch posting. Account logout
ends the Studio session, not the saved channel connection. Never use real credentials
or real uploads for the offline test suite.

### Research before suggesting YouTube copy
Install yt-dlp on the Studio server PATH and restart the server after updating.
In Upload → YouTube, enter genre or channel keywords and select Find examples.
Only the keywords go to YouTube. The server compares up to 20 public search
results by available lifetime views, not a platform-wide or recent trend chart.
Review the top three titles and excerpts before requesting a BYOK suggestion.
Only the confirmed project text and references go to the LLM, never the video.
Use copy changes the draft only. Capture the cover again to apply changed text.

### YouTube upload allowance

The account gateway and standalone Studio share a local SQLite counter when
they use the same NEKO_ACCOUNT_HOME (default ~/.neko-studio). One database per
Google API project, on a single host; separate deployments do not coordinate.
NEKO_YOUTUBE_DAILY_LIMIT defaults to 100; NEKO_YOUTUBE_ACCOUNT_LIMIT defaults
to 10 per signed-in Studio account. Set either to 0 to disable that path.
Standalone local editing uses only the shared cap. Restart after changing limits.
The counter tracks validated upload starts, not completed videos, and resets at
midnight America/Los_Angeles. It is not a live Google quota reading. Other apps,
per-channel restrictions and rate limits can cause earlier failures.
At the limit, save the MP4, optional thumbnail and title/description locally for
manual use in YouTube Studio. Never automatically retry a possibly accepted upload.

## Channel connections and YouTube reports

Open Connect channels in the sidebar or Settings. Select a platform, review
the requested access and sign in at the provider. Returning to Studio refreshes
the status; Check again retries a failed check. No login publishes a video.
A channel without server settings shows creators how to upload the MP4 themselves.
Operators: open Studio on localhost and expand **Connection check for Studio
operators** to see each channel's readiness, setting names and callback address.
It never shows values and stays hidden on public addresses.
All three channels support on-demand recent video metrics. The server only
reads the account attached to the current session and binding. OAuth login,
report reads and upload confirmation are separate actions.

- TikTok: enable Display API and request approval for video.list. Select the
  optional public video stats checkbox when connecting. Only public posts are
  listed (up to 10), never inbox drafts. This does not enable direct posting.
- Instagram: add instagram_manage_insights to the Facebook Login for Business
  configuration for views and shares. The list covers videos in the latest 10
  media items. If Meta denies expanded metrics, basic media counts are requested
  separately. Missing counts are never treated as zero.
- POST /api/publishing/{youtube,instagram,tiktok}/recent with JSON channel and
  binding. Check the connection after account changes. Responses are not cached.
  Verify with a test account for each enabled provider before release: grant,
  deny optional access, view posts, disconnect, then confirm stale bindings fail.
  Do not send real uploads during a read-only check.

View recent videos requests the connected channel's uploads playlist (up to 10
entries) and current lifetime views, likes and comments via YouTube Data API v3.
Missing counts are not zero. The optional retention control queries each selected
video for the prior 28 date labels (yesterday UTC as end date). The API may lag.
No dashboard data is persisted or used for learning.

### Optional YouTube retention API

Enable YouTube Analytics API separately. Only an explicit connect request with
`{channel:"youtube", analytics:true}` adds yt-analytics.readonly. Check
`channels.youtube.analytics` and the current binding after the callback.
POST same-origin JSON to `/api/publishing/youtube/retention` with channel
youtube, binding, videoId, startDate and endDate (YYYY-MM-DD, ≤366 days inclusive).
No report is stored or sent to a model. Empty rows mean no data, not zero.
Each bin ends at bin/100 of playback, exclusive. Repeat views can exceed 1.
https://developers.google.com/youtube/analytics/dimensions#elapsedVideoTimeRatio

V2 upload responses include exportHash (SHA-256 of MP4 bytes only). To use
matchCuts, pair the returned videoId and hash with the original project's
immutable export manifest (projectId, revision, exportHash, durationMs and
cuts with id/startMs/endMs in output time). Do not infer this from a file name,
title or current draft. No automatic manifest association yet. A YouTube-side
recut can invalidate the mapping even at the same duration. Check the published
edit before interpreting overlaps; they are not causal evidence.
