#!/bin/bash
# Run under systemd with r2-backup.env and PrivateTmp=yes. Never use a live volume or networked database.
set -euo pipefail
umask 077
stamp=${1:?snapshot timestamp required}
[[ "$stamp" =~ ^[0-9]{8}T[0-9]{12}Z$ ]]
work=$(mktemp -d)
db=
trap 'if [[ -n "$db" ]]; then docker stop -t 5 "$db" >/dev/null; fi' EXIT
python3 -B /opt/neko-studio/storage/r2_store.py recover "$work/restore" --stamp "$stamp"
cd "$work/restore"
cmp "$stamp.tar.sha256" "/var/backups/neko-studio/$stamp.tar.sha256"
ref=$(sed -n '2p' "$stamp.tar.sha256")
[[ "$ref" =~ ^ghcr.io/pumpkinzomb/neko-studio@sha256:[a-f0-9]{64}$ ]]
docker run --rm --pull=never --network none --read-only --cap-drop ALL --security-opt=no-new-privileges --tmpfs /data:rw,noexec,nosuid,size=1g,uid=10001,gid=10001,mode=0700 -i --entrypoint /app/.venv/bin/python "$ref" /app/ops/archive.py restore <"$stamp.tar.gz"
echo "Archive restored to isolated memory volume"
db=$(docker run --rm --pull=never -d --network none --tmpfs /var/lib/postgresql/data:rw,nosuid,size=768m -e POSTGRES_USER=neko -e POSTGRES_DB=drill -e POSTGRES_PASSWORD="$(openssl rand -hex 32)" pgvector/pgvector:0.8.1-pg17)
for i in {1..45}; do docker exec "$db" pg_isready -h 127.0.0.1 -U neko -d drill >/dev/null && break; sleep 1; done
docker exec -i "$db" pg_restore --exit-on-error --no-owner --no-privileges -U neko -d drill <"$stamp.pgdump"
docker exec -i "$db" psql -X -v ON_ERROR_STOP=1 -U neko -d drill <<'SQL'
SELECT count(*) AS tables FROM pg_tables WHERE schemaname='public';
DO $$
DECLARE t record; n bigint; total bigint:=0;
BEGIN
 FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP
  EXECUTE format('SELECT count(*) FROM public.%I',t.tablename) INTO n;
  total:=total+n;
 END LOOP;
 IF total=0 OR EXISTS (SELECT 1 FROM pg_index WHERE NOT indisvalid) THEN RAISE EXCEPTION 'Invalid restore'; END IF;
 RAISE NOTICE 'Readable rows: %',total;
END $$;
SQL
echo "Verified snapshot $stamp"
