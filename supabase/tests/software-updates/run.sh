#!/usr/bin/env bash
# Needs a local Postgres that this user may create databases in. Never point it at the live project.
set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"; db="${1:-software_updates_test}"
psql -d postgres -qc "drop database if exists $db with (force)" -c "create database $db"
"$dir/../transport-2/setup.sh" "$db"
psql -d "$db" -q -f "$dir/10_tests.sql"
psql -d "$db" -q -f "$dir/20_offers.sql"
echo "ALL SOFTWARE UPDATE TESTS PASSED"
