# Neko Studio — private single-VM preview

Docker Compose runs the **account** gateway only, not the personal Studio on 4173.
It publishes 127.0.0.1:4174. Keep that port free; the managed Mac account preview
uses the same port. Never expose the preview, Docker socket or account data publicly.
It also publishes 127.0.0.1:4175, the local media origin. A remote VM needs a private
connection preserving localhost:4174 and 127.0.0.1:4175. This is not a public domain/TLS deployment.

Validate with `docker compose config --quiet`. When explicitly ready to build,
use `docker compose build studio`. Before rollout, smoke test login, two independent
accounts, subtitle rendering, a new project, restart and restore on the target architecture.
The image uses Node 24, Python 3.12, the committed dependency locks, FFmpeg and Noto CJK.
Apple Vision is unavailable on Linux. The health endpoint is a liveness check, not
a provider or render probe.

The named volume at /data holds encrypted provider settings, project files and media.
PostgreSQL (accounts, sessions, edit history, conversations, usage, MCP grants) runs as the
`postgres` service with its own volume and no published port; Studio reaches it on an
internal-only Compose network. It is separate from the Mac account store and
is not a backup. For a single VM use a persistent disk (GCE Persistent Disk or
EC2 EBS) mounted at a dedicated path in place of the named volume, owned by
UID/GID 10001. Back up the whole data tree and a `pg_dump` consistently with the writer stopped,
test restores and retain both disks on VM removal. Do not run multiple replicas against this volume.
Before scaling, move media to object storage and renders to queued workers. Keep account-specific keys and signed
media access isolated. Public deployment and paid credits are not ready. OAuth setup: web/publishing/README.md.
BYOK is the only enabled payment source; missing prices are unknown, never free.

### Isolated image acceptance test

Run from the repository root after building the local image. Never mount existing data.
This command uses a fresh anonymous Docker volume, no external network or host ports.
It creates a synthetic account and fake key, renders a Korean-captioned clip, reopens
the account after server restart and restores a stopped-writer archive into a second
directory. It compares media checksums and checks SQLite integrity. It does not test
cloud snapshots or third-party OAuth.

```sh
docker run --rm -i --init --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges:true --tmpfs /tmp:size=512m,mode=1777 \
  --mount type=volume,dst=/data --entrypoint /app/.venv/bin/python \
  neko-studio:local - < tests/container_smoke.py
```

### Opt-in single-VM deployment

* `.github/workflows/studio.yml`: PR and main validation always run the web suites
  and native amd64 container smoke test. Engine, native dependency, Docker and
  build-policy changes also test arm64 (see `ops/ci_platforms.py`). Missing diff
  history defaults to both. For a full release, run Studio CI manually on main.
  Version tags (`v*`) validate both but never publish or deploy.
* `stable` tracks the guarded VM release and can be amd64-only. ARM Docker
  users should pull `stable-multi`, the last verified dual build, which may lag
  main. Both architectures in a dual index always use the same commit.
  Publishing requires
  main in the owner repository and the explicit repository variable
  `STUDIO_PUBLISH=true`. The same-named Actions secret is accepted only when the variable is unset. The default is no registry write. No VM credentials or
  public runners on the VM. Keep the separate public history; do not force push.
* `ops/compose.vm.yaml`: single Linux VM, Python >=3.12, Docker Compose v2 with
  --wait. The external data volume must be dedicated, writable by
  UID 10001, with a disk retention policy. Never reuse the personal checkout or
  its data. Provision the first account in a private local instance first.
* `ops/Caddyfile` assumes a host proxy, root + wildcard DNS and provisioned
  certificate files for both names. The only Studio port is loopback 4174.
  Set NEKO_DOMAIN to the same bare lower-case DNS name in the proxy and VM
  service. Domain mode uses secure host-only cookies and refuses public signup.
  No certificate, DNS zone or HTTPS listener is created by this template.
  Use the domain as the registered callback origin in domain mode.
* Database: create a second dedicated volume (STUDIO_DB_VOLUME, neko-*, not the
  data volume) and one random password in two private files with the same content:
  /etc/neko/db-password (owner UID 10001, 0600) for Studio and
  /etc/neko/db-password.postgres (owner UID 999, the image's postgres user, 0600).
  release.py refuses to run without them. Postgres is capped at 768 MB
  (shared_buffers 128 MB, 30 connections); the account server pools at most 6.
* Stage the reviewed checkout in /opt/neko-studio and provision /etc/neko/vm.env
  with NEKO_DOMAIN, STUDIO_VOLUME (neko-*), STUDIO_DB_VOLUME (neko-*), STUDIO_STATE, STUDIO_BACKUPS (existing
  private absolute directories), STUDIO_VM_ENABLED=yes. Only set STUDIO_AUTO_DEPLOY=yes
  after an initial reviewed deployment. Keep the backup directory on separate encrypted
  storage, with access restrictions, retention, monitoring and offsite copying.
  Each snapshot is a .tar.gz of /data plus a .pgdump (pg_dump custom format) taken in
  the same stopped-writer window; the .sha256 file lists both checksums.
  These files are a set, not encryption or authentication.
  Protect the original volume and only restore trusted snapshots. Provider OAuth app
  configuration in channels.env and proxy certificates are separate operator secrets.
* First release: ops/release.py deploy ghcr.io/pumpkinzomb/neko-studio@sha256:<digest>
  via python3 with the above environment. The operator is responsible for read-only
  registry access. Cache the prior image for rollback. No initial release is automatic.
  `sync` follows stable by immutable digest only after opt-in. It snapshots before
  switching releases. The VM verifies the repository label and the current public
  GitHub main revision, then pins the pulled registry digest. To adopt an existing
  Compose install, set STUDIO_COMPOSE_ENV=/opt/neko-studio/.env and set the
  rollback-only STUDIO_BOOTSTRAP and STUDIO_BOOTSTRAP_ID to the verified running
  local tag and its full sha256 image ID. Set STUDIO_RESERVE_BYTES for disk headroom.
  Install ops/neko-studio@.service and both timers under /etc/systemd/system,
  daemon-reload, test backup and isolated restore, then enable the timers.
  Backup at 04:00 Asia/Seoul stops Studio briefly; sessions may require login.
  Sync polls every 15 minutes and does not restart an unchanged digest.
  Google-only deployments also need STUDIO_LOGIN=yes. The domain proxy must
  forward the exact /api/publishing/youtube/callback path to the gateway.
  Never install the YouTube app secret in GitHub Actions or a browser.
   A failing health check reactivates the previous image, not
  an older database. Migrations (web/db/migrations) run at startup and are forward-only,
  so keep each one backwards compatible with the previous release. Before upgrades
  and scheduled shutdowns drain all renders; this is a downtime-based preview.
* The two optional systemd timers invoke neko-studio@.service: daily cold backup at
  04:00 UTC and optional polling every 15 minutes. No units are installed by the repo.
  Backups pause the writer and restart it even on archive errors. Sessions must sign
  in again. The tool does not automatically delete archives or prune images.
* Recovery: provision a NEW empty neko-restore-* volume. Run
  `python3 ops/release.py restore <timestamp>.tar.gz neko-restore-check` with
  the same environment and cached matching image. It also restores the paired dump
  into a NEW database (neko_restore_check) next to the live one. Verify both in
  isolation before explicitly choosing to switch; the active volume and database
  are never overwritten.
* Local checks: `python3 -m unittest discover -s tests -p test_release_ops.py`
  and, with a built web/dist and the project Python environment,
  `.venv/bin/python -m tests.container_smoke --local` (or pipe the script to
  `.venv/bin/python - --local`). The latter uses random loopback ports and a
  temporary test root. HTTPS origins are simulated; no TLS or VM is provisioned.

### Invitation-only Google / Apple preview

Use ops/compose.vm.yaml plus -f ops/compose.login.yaml for a manual HTTPS preview.
For release.py set STUDIO_LOGIN=yes in /etc/neko/vm.env. Deploy, backup restart and rollback then use the same override.
Install /etc/neko/login.env as a regular 0600 file owned by container UID 10001,
outside Git and outside studio-data. Do not paste credentials into logs or chats.
- NEKO_LOGIN_MASTER: generate a random 32-byte secret (64 hex digits) once,
  retain in a separate protected backup. Changing it changes workspace IDs and vault keys.
- NEKO_LOGIN_EMAILS: comma-separated preapproved, provider-verified addresses.
  Apple Hide My Email requires inviting the relay address instead.
- Google web client: NEKO_GOOGLE_CLIENT_ID and NEKO_GOOGLE_CLIENT_SECRET.
  Register https://nekostudio.app/auth/social/google/callback.
- Apple dedicated Services ID: NEKO_APPLE_CLIENT_ID, NEKO_APPLE_TEAM_ID,
  NEKO_APPLE_KEY_ID and NEKO_APPLE_PRIVATE_KEY (quoted PKCS8 with escaped newlines).
  Register nekostudio.app and https://nekostudio.app/auth/social/apple/callback.
- Never log callback query strings or bodies.
  Configure only ready providers. Do not grant publishing scopes for login.
  Google, Apple and local logins intentionally open different workspaces, even for
  the same email. Removing an invitation blocks future login, not existing sessions.
  Restrict this to trusted testers: account workers share a container and OS user.

### Production Google-only gateway

Use ops/Caddyfile.google with the login overlay. Set NEKO_LOGIN_MODE=google,
NEKO_GOOGLE_CLIENT_ID (public GIS web ID), NEKO_LOGIN_MASTER and NEKO_LOGIN_EMAILS
in /etc/neko/login.env. Requires the nekochat.xyz Workspace hosted domain (override
with NEKO_GOOGLE_HD; leave it unset in production) and a verified invited address.
The same landing runs locally on http://localhost:<port>; see
[local Google login](local-google-login.ko.md). This mode does not use Google client secrets, passwords,
guest sessions, Apple or channel permissions. The canonical HTTPS origin is
https://nekostudio.app (NEKO_DOMAIN) and GIS redirects to /auth/social/google/callback.
The app, /mcp, /oauth/* and /.well-known/* are all on that origin; media is on
NEKO_MEDIA_ORIGIN (https://media.nekostudio.app). NEKO_LEGACY_DOMAINS=studio.nekochat.xyz
makes the old domain and its id-* hosts answer 301 to the new origin; on-demand TLS
for those old hosts checks the private loopback /internal/cert allowlist, which accepts
only the legacy domain and hosts of existing accounts. Never expose that endpoint or
port 4174. The owner steps for the move are in docs/single-domain-checklist.md.

### Remote release verification

For an already provisioned VM with automatic sync enabled, publish through the
existing Studio CI main push or its manual dispatch on main. No interactive
Google Cloud session, SSH key or webhook on the VM is required for this path.
Image publication alone is not deployment: the existing VM timer checks stable
every 15 minutes, verifies the main SHA and registry digest, snapshots and rolls
back an unhealthy candidate. The verify-live job waits up to 24 minutes for two
HTTPS 200 responses from the public /healthz with body ok and the exact
X-Studio-Revision. Run python3 ops/verify_live.py FULL_PUBLIC_MAIN_SHA to repeat
the read-only check. A superseded revision is not a verified deployment.
An expired local gcloud session still requires reauthentication for manual VM
administration. Do not disable reauthentication or add permanent cloud keys.
