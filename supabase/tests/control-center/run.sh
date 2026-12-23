#!/usr/bin/env bash
# Runs the Control Center migration tests on a throwaway LOCAL Postgres 15+ database (never the live project).
#   PGHOST=localhost PGUSER=postgres supabase/tests/control-center/run.sh
set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"
db="cc_test_$$"
psql -d postgres -qc "create database $db"
trap 'psql -d postgres -qc "drop database if exists $db" >/dev/null' EXIT
psql -d "$db" -q -v ON_ERROR_STOP=1 -f "$dir/00_local_stubs.sql"
for m in 20261218090000_radx_control_center_core 20261218090100_radx_control_center_events 20261218090200_radx_control_center_rpcs 20261222090000_radx_control_center_security_hardening 20261228090000_school_data_privacy; do
  psql -d "$db" -q -v ON_ERROR_STOP=1 -f "$dir/../../migrations/$m.sql" 2>&1 | grep -v NOTICE || true
done
# Re-applying must be safe (idempotent migrations)
for m in 20261218090000_radx_control_center_core 20261218090100_radx_control_center_events 20261218090200_radx_control_center_rpcs 20261222090000_radx_control_center_security_hardening 20261228090000_school_data_privacy; do
  psql -d "$db" -q -v ON_ERROR_STOP=1 -f "$dir/../../migrations/$m.sql" 2>&1 | grep -v NOTICE || true
done
psql -d "$db" -q -v ON_ERROR_STOP=1 -f "$dir/10_control_center_tests.sql" -f "$dir/20_security_hardening_tests.sql" -f "$dir/30_school_data_privacy_tests.sql" 2>&1 | grep -E "ok |FAIL|ERROR|PASSED"
