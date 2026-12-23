#!/usr/bin/env bash
# Storage usage, pricing and billing tests with 15 dummy schools on a throwaway LOCAL Postgres 15+ database (never the live project).
#   PGHOST=localhost PGUSER=postgres supabase/tests/storage-billing/run.sh
set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"; db="stg_test_$$"
psql -d postgres -qc "create database $db"
trap 'psql -d postgres -qc "drop database if exists $db with (force)" >/dev/null' EXIT
"$dir/setup.sh" "$db"
psql -d "$db" -q -v ON_ERROR_STOP=1 -f "$dir/demo_data.sql" 2>&1 | grep -v NOTICE || true
out="$(psql -d "$db" -q -v ON_ERROR_STOP=1 -f "$dir/10_storage_billing_tests.sql" 2>&1)" || { echo "$out" | grep -E "ok |FAIL|ERROR|CONTEXT|DETAIL|WARNING"; exit 1; }
echo "$out" | grep -oE "ok .*|FAIL.*|WARNING: .*failed.*"
echo "ALL STORAGE BILLING TESTS PASSED"
