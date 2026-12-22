#!/usr/bin/env bash
# Release and website tests on a throwaway LOCAL Postgres 15+ database (never the live project).
#   PGHOST=localhost PGUSER=postgres supabase/tests/releases/run.sh
set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"; db="release_test_$$"
psql -d postgres -qc "create database $db"
trap 'psql -d postgres -qc "drop database if exists $db with (force)" >/dev/null' EXIT
"$dir/setup.sh" "$db"
out="$(psql -d "$db" -q -v ON_ERROR_STOP=1 -f "$dir/10_release_tests.sql" 2>&1)" || { echo "$out" | grep -E "ok |FAIL|ERROR|CONTEXT|DETAIL"; exit 1; }
echo "$out" | grep -oE "ok .*|FAIL.*"
echo "ALL RELEASE TESTS PASSED"
