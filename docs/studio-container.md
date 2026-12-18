# Neko Studio — private single-VM preview

Docker Compose runs the **account** gateway only, not the personal Studio on 4173.
It publishes 127.0.0.1:4174. Keep that port free; the managed Mac account preview
uses the same port. Never expose the preview, Docker socket or account data publicly.
A remote VM needs a private connection preserving localhost:4174 and
<account>.localhost:4174. This is not a public domain/TLS deployment.

Validate with `docker compose config --quiet`. When explicitly ready to build,
use `docker compose build studio`. Before rollout, smoke test login, two independent
accounts, subtitle rendering, a new project, restart and restore on the target architecture.
The image uses Node 24, Python 3.12, the committed dependency locks, FFmpeg and Noto CJK.
Apple Vision is unavailable on Linux. The health endpoint is a liveness check, not
a provider or render probe.

The named volume at /data holds encrypted provider settings, password verifiers,
project files, SQLite and media. It is separate from the Mac account store and
is not a backup. For a single VM use a persistent disk (GCE Persistent Disk or
EC2 EBS) mounted at a dedicated path in place of the named volume, owned by
UID/GID 10001. Back up the whole data tree consistently with writers stopped,
test restores and retain the disk on VM removal. Do not mount object storage
directly as SQLite. Do not run multiple replicas against this volume.
Before scaling, move media to object storage, identity and billing to a transactional
database, and renders to queued workers. Keep account-specific keys and signed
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

### Inactive single-VM templates (not installed)

* `.github/workflows/studio.yml`: PR and main validation use the web suites plus
  native amd64 and arm64 builds and the isolated container test. Releases require
  main in the owner repository and the explicit repository variable
  `STUDIO_PUBLISH=true`. The default is no registry write. No VM credentials or
  public runners on the VM. Keep the separate public history; do not force push.
* `ops/compose.vm.yaml`: single Linux VM, Python >=3.12, Docker Compose v2 with
  --wait and Buildx. The external data volume must be dedicated, writable by
  UID 10001, with a disk retention policy. Never reuse the personal checkout or
  its data. Provision the first account in a private local instance first.
* `ops/Caddyfile` assumes a host proxy, root + wildcard DNS and provisioned
  certificate files for both names. The only Studio port is loopback 4174.
  Set NEKO_DOMAIN to the same bare lower-case DNS name in the proxy and VM
  service. Domain mode uses secure host-only cookies and refuses public signup.
  No certificate, DNS zone or HTTPS listener is created by this template.
  Use the domain as the registered callback origin in domain mode.
* Stage the reviewed checkout in /opt/neko-studio and provision /etc/neko/vm.env
  with NEKO_DOMAIN, STUDIO_VOLUME (neko-*), STUDIO_STATE, STUDIO_BACKUPS (existing
  private absolute directories), STUDIO_VM_ENABLED=yes. Only set STUDIO_AUTO_DEPLOY=yes
  after an initial reviewed deployment. Keep the backup directory on separate encrypted
  storage, with access restrictions, retention, monitoring and offsite copying.
  The .tar.gz and its .sha256 metadata are a pair, not encryption or authentication.
  Protect the original volume and only restore trusted snapshots. Provider OAuth app
  configuration in channels.env and proxy certificates are separate operator secrets.
* First release: ops/release.py deploy ghcr.io/pumpkinzomb/neko-studio@sha256:<digest>
  via python3 with the above environment. The operator is responsible for read-only
  registry access. Cache the prior image for rollback. No initial release is automatic.
  `sync` follows stable by immutable digest only after opt-in. It snapshots before
  switching releases. A failing health check reactivates the previous image, not
  an older database. Keep schema migrations backwards compatible. Before upgrades
  and scheduled shutdowns drain all renders; this is a downtime-based preview.
* The two optional systemd timers invoke neko-studio@.service: daily cold backup at
  04:00 UTC and optional polling every 15 minutes. No units are installed by the repo.
  Backups pause the writer and restart it even on archive errors. Sessions must sign
  in again. The tool does not automatically delete archives or prune images.
* Recovery: provision a NEW empty neko-restore-* volume. Run
  `python3 ops/release.py restore <timestamp>.tar.gz neko-restore-check` with
  the same environment and cached matching image. Verify the new volume in isolation
  before explicitly choosing to switch; the active volume is never overwritten.
* Local checks: `python3 -m unittest discover -s tests -p test_release_ops.py`
  and, with a built web/dist and the project Python environment,
  `.venv/bin/python -m tests.container_smoke --local` (or pipe the script to
  `.venv/bin/python - --local`). The latter uses random loopback ports and a
  temporary test root. HTTPS origins are simulated; no TLS or VM is provisioned.
