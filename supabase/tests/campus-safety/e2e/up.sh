#!/usr/bin/env bash
# Local end-to-end stack for Campus Safety: real Postgres + PostgREST + the real edge functions + a real RTSP camera stream.
# Needs: PGHOST/PGUSER/PGPASSWORD for a local Postgres, and TOOLS with deno, postgrest, mediamtx, ffmpeg and a test video.
#   TOOLS=/opt/t e2e/up.sh   -> starts everything and stays in the foreground
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../../../.." && pwd)"; T="${TOOLS:?}"; W="${WORK:-/tmp/safety-e2e}"
rm -rf "$W"; mkdir -p "$W/files"; export DB=safety_e2e SELF=http://127.0.0.1:54321 JWT_SECRET=local-test-secret-that-is-long-enough-000
trap 'kill $(jobs -p) 2>/dev/null' EXIT
psql -d postgres -qc "drop database if exists $DB with (force)" -c "create database $DB"
"$here/../setup.sh" "$DB" >/dev/null; psql -d "$DB" -q -v ON_ERROR_STOP=1 -f "$here/seed.sql" -f "$here/app.sql" >/dev/null
tok() { python3 -c "import hmac,hashlib,base64,json,sys;b=lambda x:base64.urlsafe_b64encode(x).decode().rstrip('=');m=b(b'{\"alg\":\"HS256\",\"typ\":\"JWT\"}')+'.'+b(json.dumps({'role':sys.argv[1],'exp':4102444800}).encode());print(m+'.'+b(hmac.new(b'$JWT_SECRET',m.encode(),hashlib.sha256).digest()))" "$1"; }
export SUPABASE_URL=$SELF SUPABASE_ANON_KEY="$(tok anon)" SUPABASE_SERVICE_ROLE_KEY="$(tok service_role)" REST_URL=http://127.0.0.1:54322 FILES="$W/files" DENO_TLS_CA_STORE=system
printf '%s' "$SUPABASE_ANON_KEY" > "$W/anon"; printf '%s' "$SUPABASE_SERVICE_ROLE_KEY" > "$W/service"
USERS="$(psql -d "$DB" -Atc "select json_object_agg(email,id) from auth.users")"; export USERS
PGRST_DB_URI="postgres://$PGUSER:$PGPASSWORD@$PGHOST/$DB" PGRST_DB_SCHEMAS=public PGRST_DB_ANON_ROLE=anon PGRST_JWT_SECRET=$JWT_SECRET PGRST_SERVER_PORT=54322 PGRST_LOG_LEVEL=error "$T/pgrst/postgrest" > "$W/rest.log" 2>&1 &
# the functions are copied out so that Deno uses its own packages, not the web app's
cp -r "$repo/supabase/functions" "$here/serve.ts" "$here/stack.ts" "$W/"; echo 'export {};' > "$W/empty.ts"
echo '{"nodeModulesDir":"none","imports":{"https://esm.sh/@supabase/supabase-js@2":"npm:@supabase/supabase-js@2","jsr:@supabase/functions-js/edge-runtime.d.ts":"./empty.ts"}}' > "$W/deno.json"
cd "$W"; export FUNCTIONS='{}' p=54331
for f in safety-gateway safety-media safety-worker qr-attendance; do "$T/deno/deno" run -A serve.ts $p functions/$f/index.ts > "$W/$f.log" 2>&1 & FUNCTIONS="$(python3 -c "import json,sys;d=json.loads(sys.argv[1]);d['$f']='http://127.0.0.1:$p';print(json.dumps(d))" "$FUNCTIONS")"; p=$((p+1)); done
"$T/deno/deno" run -A stack.ts > "$W/stack.log" 2>&1 &
cat > "$W/mtx.yml" <<Y
logLevel: error
rtspAddress: 127.0.0.1:8554
rtmp: no
hls: no
webrtc: no
srt: no
authInternalUsers:
  - {user: any, ips: ['127.0.0.1'], permissions: [{action: publish}]}
  - {user: viewer, pass: 'cam-p@ss', permissions: [{action: read}]}
paths: {all_others: {}}
Y
"$T/mtx/mediamtx" "$W/mtx.yml" > "$W/mtx.log" 2>&1 &
sleep 2; ffmpeg -nostdin -loglevel quiet -re -stream_loop -1 -i "$T/vtest.avi" -an -c:v libx264 -preset ultrafast -tune zerolatency -g 20 -f rtsp -rtsp_transport tcp rtsp://127.0.0.1:8554/campus &
echo "ready: $SELF"; wait
