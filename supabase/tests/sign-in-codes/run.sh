#!/usr/bin/env bash
# Sign-in code tests on a throwaway LOCAL Postgres 15+ database (never the live project), then the Edge Function handler in Node.
#   PGHOST=localhost PGUSER=postgres supabase/tests/sign-in-codes/run.sh
set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"; db="otp_test_$$"; mig="$dir/../../migrations/20270101090000_sign_in_codes.sql"
psql -d postgres -qc "create database $db"
trap 'psql -d postgres -qc "drop database if exists $db with (force)" >/dev/null; psql -d postgres -qc "alter role authenticator reset pgrst.db_pre_request" 2>/dev/null || true' EXIT
q() { psql -d "$db" -q -v ON_ERROR_STOP=1 "$@" 2>&1 | grep -v NOTICE || [ "${PIPESTATUS[0]}" -eq 0 ]; }
q -f "$dir/../control-center/00_local_stubs.sql" -c "do \$\$ begin if not exists (select 1 from pg_roles where rolname='authenticator') then create role authenticator noinherit; end if; end \$\$"
q -1 -f "$mig"; q -1 -f "$mig"   # applying again must be safe
out="$(psql -d "$db" -q -v ON_ERROR_STOP=1 -f "$dir/10_sign_in_code_tests.sql" 2>&1)" || { echo "$out" | grep -E "ok |FAIL|ERROR|CONTEXT|DETAIL"; exit 1; }
echo "$out" | sed -n "s/.*NOTICE:  ok /ok /p"
root="$dir/../../.."; mkdir -p "$root/node_modules/.cache"
"$root/node_modules/.bin/esbuild" "$dir/handler.test.ts" --bundle --platform=node --format=esm --log-level=warning --outfile="$root/node_modules/.cache/otp-handler.test.mjs"
node "$root/node_modules/.cache/otp-handler.test.mjs"
echo "ALL SIGN-IN CODE TESTS PASSED"
