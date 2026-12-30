#!/usr/bin/env bash
# RADX product registry tests on a throwaway LOCAL Postgres 15+ database (never the live project).
#   PGHOST=localhost PGUSER=postgres supabase/tests/products/run.sh
set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"; mig="$dir/../../migrations"; db="product_test_$$"
psql -d postgres -qc "create database $db"
trap 'psql -d postgres -qc "drop database if exists $db with (force)" >/dev/null' EXIT
"$dir/../releases/setup.sh" "$db"
for i in 1 2; do for m in "$mig"/20261226*.sql "$mig"/20270115090000_install_any_device.sql "$mig"/20270116090000_install_counts.sql; do psql -d "$db" -q -1 -v ON_ERROR_STOP=1 -f "$m" 2>&1 | grep -v NOTICE || [ "${PIPESTATUS[0]}" -eq 0 ]; done; done   # applying again must be safe
out="$(psql -d "$db" -q -v ON_ERROR_STOP=1 -f "$dir/10_product_tests.sql" 2>&1)" || { echo "$out" | grep -E "ok |FAIL|ERROR|CONTEXT|DETAIL"; exit 1; }
echo "$out" | grep -oE "ok .*|FAIL.*"
echo "ALL PRODUCT TESTS PASSED"
