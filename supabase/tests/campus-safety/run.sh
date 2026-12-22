#!/usr/bin/env bash
# Campus Safety tests on a throwaway LOCAL Postgres 15+ database (never the live project).
#   PGHOST=localhost PGUSER=postgres supabase/tests/campus-safety/run.sh
set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"; mig="$dir/../../migrations"
db="safety_test_$$"
psql -d postgres -qc "create database $db"
trap 'psql -d postgres -qc "drop database if exists $db with (force)" >/dev/null' EXIT
"$dir/setup.sh" "$db" >/dev/null
out="$(psql -d "$db" -q -v ON_ERROR_STOP=1 -f "$dir/10_safety_tests.sql" 2>&1)" || { echo "$out" | grep -E "ok |FAIL|ERROR|CONTEXT|DETAIL"; exit 1; }
echo "$out" | grep -oE "ok .*|FAIL.*"
# The same detection reported by two connections at the same moment must give one incident.
key="$(psql -d "$db" -Atc "select v from test_vars where k = 'race'")"
for n in 1 2 3; do psql -d "$db" -qAtc "set role service_role; select safety_gw_event('token-a', replace('$key','RACE','race-uid-$n')::jsonb)" >/dev/null & done; wait
n="$(psql -d "$db" -Atc "select count(*) from safety_incidents where category_key = 'unattended_object'")"
[ "$n" = "1" ] && echo "ok three simultaneous reports give one incident" || { echo "FAIL race: $n incidents, expected 1"; exit 1; }
echo "ALL CAMPUS SAFETY TESTS PASSED"
