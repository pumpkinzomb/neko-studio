# Channel upload

**Upload to a channel** below an applied production plan sends one finished local MP4 to YouTube, TikTok or Instagram. It is off until you configure a channel. Nothing is sent until you confirm the destination and title.

| Channel | What happens | Works with the local Studio |
| --- | --- | --- |
| Instagram | Publishes a Reel after explicit confirmation. Not a draft. | Requires HTTPS callback and Meta setup. |
| YouTube | Private by default. Review the connected channel, title, description, optional thumbnail and visibility before sending. | Yes |
| TikTok | Sends the video to the creator's TikTok **inbox** as a draft. You finish and post it in the TikTok app. Direct post is not implemented. | Only when the Studio is opened at a registered HTTPS address |

In personal mode (4173), sign-in uses each provider's OAuth web flow. The client secret stays in the server environment. Access tokens stay in the Web server's memory, bound to the browser that signed in by an HttpOnly cookie. They are never written to disk or sent to the browser. Restarting the server signs you out. **Disconnect** forgets the token and requests revocation for YouTube/TikTok. Remove Meta permissions separately.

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

## Account service (4174)

Settings → Connected channels links one destination per provider per Studio account.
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
account.localhost:4174 origin using a short-lived ticket (or the initiating HTTPS account subdomain when NEKO_DOMAIN is set). Use the same browser on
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

Tokens are encrypted per account in work/.vimax/channels.enc. Reconnect after expiry.
No automatic refresh, scheduling or multi-destination batch posting. Account logout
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
