# Optional early Studio sync

The existing 15-minute sync timer stays enabled. Without the receiver or CI
key, release verification still works. The receiver only signals the normal
sync unit; it never selects an image, runs shell input or changes opt-in.

Provision once on the Studio VM after reviewing the release:
1. Install wake.py as root:root mode 0644 (the service uses DynamicUser) at /opt/neko-studio/ops/wake.py and the matching
   neko-wake.service and neko-wake.path in /etc/systemd/system.
2. Store a random single-line ASCII key (at least 32 random bytes, encoded
   as hex) in /etc/neko/wake.key, root-only mode 0600. Set the matching
   GitHub Actions repository secret STUDIO_WAKE_KEY using a secure channel.
3. Reload systemd, enable and start neko-wake.service and neko-wake.path.
   Verify both are active. Merge only the /ops/studio-wake reverse_proxy
   route into the production Caddy site; validate before reloading.
4. Unsigned requests must fail. Check the next main release: accepted wake,
   sync journal, then two matching public health responses. Actions reports
   live, superseded, or unconfirmed. GitHub notification delivery depends on
   account settings. No external notification service receives release data.

To disable, remove the Actions secret, remove the route, then stop and
disable the path and service. Do not disable the fallback timer.
