# Channel upload

**Upload to a channel** below an applied production plan sends one finished local MP4 to YouTube or TikTok. It is off until you configure a channel. Nothing is sent until you confirm the destination and title.

| Channel | What happens | Works with the local Studio |
| --- | --- | --- |
| YouTube | Uploads a **private** video to the signed-in channel. No other visibility can be requested. | Yes |
| TikTok | Sends the video to the creator's TikTok **inbox** as a draft. You finish and post it in the TikTok app. Direct post is not implemented. | Only when the Studio is opened at a registered HTTPS address |

Sign-in uses each provider's OAuth web flow. The client secret stays in the server environment. Access tokens stay in the Web server's memory, bound to the browser that signed in by an HttpOnly cookie. They are never written to disk or sent to the browser. Restarting the server signs you out. **Disconnect** forgets the token and asks the provider to revoke it.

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

Each upload uses about 1,600 units of the free daily API quota (10,000 by default). Google keeps videos from unverified API projects private, which matches what this panel does. Change visibility later in YouTube Studio.

## TikTok

TikTok Login Kit for web only returns to a registered HTTPS redirect URI. The local Studio runs on plain HTTP, so TikTok stays unavailable by default and the panel shows manual steps instead: keep the MP4, upload it in the TikTok app or website, and post it yourself.

The Studio does not relay callbacks or expose itself to the internet. If you already serve the Studio over HTTPS at an address you control and registered with TikTok, you can enable inbox upload:

1. In the TikTok developer portal, add **Login Kit** and the **Content Posting API** to your app, request the `video.upload` scope, and register this redirect URI with your HTTPS address:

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

- **YouTube**: the video ID and a YouTube Studio link. YouTube may still be processing the file. If YouTube reports any visibility other than private, the panel says so.
- **TikTok**: a reference ID. The video is not posted; open the inbox notification in the TikTok app to finish.
- A failed upload shows the reason without provider details. If YouTube accepted the file but returned no video ID, check YouTube Studio before trying again.

## Tests

`publishing.test.mjs` and `src/publishing/publishCore.test.ts` run offline against a fake provider. They never call Google or TikTok.
