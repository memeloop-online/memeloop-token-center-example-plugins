#!/usr/bin/env bash
set -euo pipefail
image='ghcr.io/memeloop-online/memeloop-token-center@sha256:539f8d4fc024e0aaddbad5cfbd18e269b60987ccbaef0389dffadaaa497cc341'
scratch=$(mktemp -d)
name=health-fallback-ci
trap 'docker rm -f "$name" >/dev/null 2>&1 || true; rm -rf "$scratch"' EXIT
plugin="$scratch/plugins/mtc-health-intelligence"
mkdir -p "$plugin"
cp component-release-manifest.json "$plugin/plugin.json"
cp plugin.wasm "$plugin/"
cp -R ui "$plugin/"
printf '{"published-snapshot-ci":{"root":"/work/plugins","grants":{}}}\n' > "$scratch/inventory.json"
chmod 777 "$scratch"
export MTC_SERVICE_TOKEN=$(openssl rand -hex 32)
export MTC_KEY_PEPPER=$(openssl rand -hex 32)
docker run -d --name "$name" -p 127.0.0.1:18080:8080 \
  --mount "type=bind,src=$scratch,dst=/work" \
  -e MTC_SERVICE_TOKEN -e MTC_KEY_PEPPER \
  -e 'MTC_DATABASE_URL=sqlite:///work/acceptance.db?mode=rwc' \
  -e MTC_DATABASE_MAX_CONNECTIONS=2 -e MTC_RUN_MIGRATIONS_ON_START=true \
  -e MTC_ARCHIVE_BACKEND=filesystem -e MTC_ARCHIVE_PATH=/work/archive \
  -e MTC_RESPONSES_REQUEST_SPOOL_PATH=/work/spool -e MTC_PLUGIN_INVENTORY_FILE=/work/inventory.json \
  -e MTC_LISTEN=0.0.0.0:8080 "$image" serve --role control >/dev/null
for ((i=0;i<60;i++)); do
  if curl -fsS -H "Authorization: Bearer $MTC_SERVICE_TOKEN" \
    'http://127.0.0.1:18080/internal/v1/plugin-runtime/candidates' >/dev/null 2>&1; then
    node scripts/verify-health-fallback-browser.mjs
    exit
  fi
  sleep 1
done
docker logs "$name"
exit 1
