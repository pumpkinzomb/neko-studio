# Owner checklist: PostgreSQL, one origin on nekostudio.app, media origin

Nothing here is done by the repository or CI. Do the steps in order.

Target layout:

| Host | Serves |
| --- | --- |
| `nekostudio.app` | App, sign-in, `/mcp`, `/oauth/*`, `/.well-known/*`, marketing pages (`NEKO_DOMAIN`) |
| `media.nekostudio.app` | User media through signed URLs only (`NEKO_MEDIA_ORIGIN`) |
| `studio.nekochat.xyz`, `id-*.studio.nekochat.xyz` | 301 to the same path on `https://nekostudio.app`, `X-Robots-Tag: noindex` except for public pages on `studio.nekochat.xyz` (`NEKO_LEGACY_DOMAINS`) |

## 1. Before the deploy window

### DNS (Cloudflare, zone `nekostudio.app`)

| Type | Name | Content | Proxy |
| --- | --- | --- | --- |
| A | `@` | VM external IPv4 | DNS only (grey cloud) |
| A | `media` | VM external IPv4 | DNS only (grey cloud) |
| AAAA | `@`, `media` | VM IPv6, only if the VM has one | DNS only |

Use DNS only. Caddy on the VM gets the certificates itself (ACME HTTP-01/TLS-ALPN on ports
80/443), and with the orange cloud Cloudflare would terminate TLS and see session cookies and
OAuth tokens. Don't add a CAA record, or add one that allows `letsencrypt.org` and `pki.goog`.
`.app` is HSTS-preloaded: browsers only ever use `https://` on it, so the VM must answer on 443
before you send anyone there. Check with `dig +short nekostudio.app media.nekostudio.app`.

Keep the existing `studio.nekochat.xyz` and `*.studio.nekochat.xyz` records: they now only
carry the 301s. You can drop them after search engines have moved (months).

### Google Cloud console (the GIS web client in `login.env`)

- APIs & Services › Credentials › the web client:
  - Authorized JavaScript origins: add `https://nekostudio.app`.
  - Authorized redirect URIs: add `https://nekostudio.app/auth/social/google/callback`.
  - Keep the `studio.nekochat.xyz` entries until the move is verified, then remove them and any
    `https://id-….studio.nekochat.xyz` entries.
  - Optional, for real Google sign-in on your Mac: `http://localhost:4174` and
    `http://localhost:4174/auth/social/google/callback` (see `docs/local-google-login.ko.md`).
- OAuth consent screen › Branding: add `nekostudio.app` to Authorized domains and point the
  home, privacy and terms links at `https://nekostudio.app/`, `/site/privacy.html`,
  `/site/terms.html`.

### Media origin

Recommended: `media.nekostudio.app`. It needs no extra purchase and is isolated enough here:

- The session cookie is `__Host-neko_session`: host-only, so it is never sent to
  `media.nekostudio.app`, and a page on the media host cannot overwrite it.
- Every state-changing request must carry the app's exact `Origin`; the media origin is not it.
- Media responses carry a `sandbox` CSP (no scripts, no forms), `nosniff`, no cookies, and CORS
  for the app origin only.

The trade-off: a subdomain is the same *site*, so `SameSite` gives no protection between the two,
and a script that somehow ran on the media host could set non-`__Host-` cookies for
`.nekostudio.app`. A separate registrable domain (e.g. `nekostudio-media.app`, like Google's
`googleusercontent.com`) removes that class entirely at the cost of a second domain. If Studio ever
serves user HTML that must run scripts, move media to a separate domain first.

### VM settings (`/etc/neko/vm.env`)

```sh
NEKO_DOMAIN=nekostudio.app
NEKO_MEDIA_ORIGIN=https://media.nekostudio.app
NEKO_LEGACY_DOMAINS=studio.nekochat.xyz
STUDIO_DB_VOLUME=neko-studio-db
```

- Database secrets: one random password in two files with the same content:
  `/etc/neko/db-password` (owner UID 10001, mode 0600) and `/etc/neko/db-password.postgres`
  (owner UID 999, mode 0600). Create the volume: `docker volume create neko-studio-db`.
- Optional: a Search Console token for the new property in `login.env`
  (`NEKO_GOOGLE_SITE_VERIFICATION`).

### Caddy

Install the new `ops/Caddyfile.google` (sites `nekostudio.app`, `media.nekostudio.app`,
`studio.nekochat.xyz`, and on-demand TLS for old `id-*` hosts of existing accounts).
`caddy validate` it now; reload only in the window.

### Drafts in old browsers

Drafts that only lived in a browser's local storage on `studio.nekochat.xyz` or an old `id-…`
host stay in that host's storage. Open each project once there and save before the window.

If `nekostudio.app` is not live by the window, you can still do the PostgreSQL move with
`NEKO_DOMAIN=studio.nekochat.xyz`, `NEKO_MEDIA_ORIGIN=https://studio-media.nekochat.xyz`, no
`NEKO_LEGACY_DOMAINS`, and the matching site names in the Caddyfile. Moving to `nekostudio.app`
later is the same env and Caddy change; it signs everyone out and revokes MCP devices once more.

## 2. Deploy window (downtime, a few minutes)

1. `python3 ops/release.py backup` — cold snapshot of `/data` (the old SQLite files are inside it).
   This is the rollback point.
2. Stop Studio: `docker compose -p neko-studio-vm -f ops/compose.vm.yaml -f ops/compose.login.yaml stop studio`.
3. Start only PostgreSQL with the new release image env (`STUDIO_IMAGE=<new digest>`):
   `docker compose … up -d --wait postgres`.
4. Import the old SQLite data with the new image (Studio still stopped):
   ```sh
   docker compose … run --rm --no-deps --entrypoint node studio web/db/migrate-legacy.mjs --home /data --dry-run
   docker compose … run --rm --no-deps --entrypoint node studio web/db/migrate-legacy.mjs --home /data
   ```
   The dry run prints per-account counts (source → already in PostgreSQL) and writes nothing.
   The import ends with `Verification: OK`; any `MISMATCH` exits non-zero: stop there and roll
   back. Re-running is safe: finished files are skipped.
5. Deploy: `python3 ops/release.py deploy ghcr.io/pumpkinzomb/neko-studio@sha256:<digest>`.
   Startup runs the migrations, then revokes MCP devices approved for any other `/mcp` URL
   (`resource_moved`).
6. Reload Caddy with the new Caddyfile.
7. Check:
   - `https://nekostudio.app/` shows the Google landing page; sign in (everyone signs in once
     more: cookies are per host).
   - A project's media loads from `media.nekostudio.app`.
   - `https://studio.nekochat.xyz/x` and an old `https://id-….studio.nekochat.xyz/x` answer 301
     to `https://nekostudio.app/x`.
   - `https://nekostudio.app/robots.txt` and `/sitemap.xml` list `https://nekostudio.app` URLs.
8. Reconnect MCP clients with `https://nekostudio.app/mcp` (old devices show as disconnected in
   Settings › MCP connections). For the stdio bridge:
   `bridge.mjs login --url https://nekostudio.app/mcp`.
9. Take a fresh backup: `python3 ops/release.py backup` (now archive + `.pgdump`).
10. Search Console: add the `nekostudio.app` property, submit `https://nekostudio.app/sitemap.xml`,
    and use Change of Address on the `studio.nekochat.xyz` property.

## 3. Rollback

- **Before step 5 succeeded**: nothing on the old release changed. Start the old image again
  (`release.py deploy <old digest>`, or `docker compose … up -d studio` with the old
  `STUDIO_IMAGE`) and restore the old Caddyfile. The old release never reads PostgreSQL; the
  SQLite files in `/data` were only read by the import. The new DNS records do no harm.
- **After step 5**: `release.py` already reactivates the previous image if the new one fails its
  health check. To go back later, deploy the old digest and restore the old Caddyfile. Anything
  written after the switch (edits, conversations, sessions, MCP devices) is only in PostgreSQL and
  not visible to the old release; the SQLite files hold the state from the window. Media files are
  shared and unaffected.
- To start the import over: `docker compose … down postgres`, `docker volume rm neko-studio-db`,
  create it again and repeat from step 3.
- Restore drill: `python3 ops/release.py restore <stamp>.tar.gz neko-restore-check` restores files
  into a new volume and the paired dump into a new database `neko_restore_check`.

## 4. After a week

- Remove the `studio.nekochat.xyz` origins and redirect URIs from the Google client.
- Remove the old SQLite files from `/data` only after a verified PostgreSQL backup and restore
  drill (they are inside older snapshots anyway).
