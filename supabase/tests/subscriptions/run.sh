#!/usr/bin/env bash
# Subscription, pricing and billing tests on a throwaway LOCAL Postgres 15+ database (never the live project).
#   PGHOST=localhost PGUSER=postgres supabase/tests/subscriptions/run.sh
set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"; mig="$dir/../../migrations"
db="sub_test_$$"
psql -d postgres -qc "create database $db"
trap 'psql -d postgres -qc "drop database if exists $db with (force)" >/dev/null' EXIT
run() { psql -d "$db" -q -v ON_ERROR_STOP=1 "$@" 2>&1 | grep -v NOTICE || [ "${PIPESTATUS[0]}" -eq 0 ]; }
run -f "$dir/../control-center/00_local_stubs.sql" -f "$dir/00_extra_stubs.sql"
for m in 20261218090000_radx_control_center_core 20261218090100_radx_control_center_events 20261218090200_radx_control_center_rpcs 20261222090000_radx_control_center_security_hardening; do run -f "$mig/$m.sql"; done
run -f "$dir/05_existing_schools.sql"
subs="20261223090000_subscription_core 20261223090100_subscription_engine 20261223090200_subscription_admin"
for m in $subs; do run -1 -f "$mig/$m.sql"; done
for m in $subs; do run -1 -f "$mig/$m.sql"; done   # applying again must be safe
for i in 1 2; do run -1 -f "$mig/20270110090000_payment_collection_methods.sql"; done
out="$(psql -d "$db" -q -v ON_ERROR_STOP=1 -f "$dir/10_subscription_tests.sql" 2>&1)" || { echo "$out" | grep -E "ok |FAIL|ERROR|CONTEXT|DETAIL"; exit 1; }
echo "$out" | grep -oE "ok .*|FAIL.*"
# Two admissions at the same moment for the last free place: exactly one may succeed.
school="$(psql -d "$db" -Atc "select school_id from school_tenants where school_name = 'Race School'")"
ins() { psql -d "$db" -q -c "select set_config('request.jwt.claims','{\"sub\":\"00000000-0000-0000-0000-0000000000c1\",\"role\":\"authenticated\"}',false)" \
  -c "begin; insert into school_people(school_id,person_id,record_type,full_name) values ('$school','$1','Student','$1'); select pg_sleep(0.4); commit;" >/dev/null 2>&1; }
ins RA & ins RB & ins RC & wait || true
n="$(psql -d "$db" -Atc "select count(*) from school_people where school_id = '$school'")"
[ "$n" = "2" ] && echo "ok three simultaneous admissions, one place left: one accepted" || { echo "FAIL race: $n students, expected 2"; exit 1; }
echo "ALL SUBSCRIPTION TESTS PASSED"
