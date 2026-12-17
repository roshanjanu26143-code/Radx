#!/usr/bin/env bash
# Runs the exam seating SQL suite on a scratch Postgres 16 (never production).
# Usage: PGHOST=... PGPORT=... PGUSER=postgres ./run.sh
set -euo pipefail
cd "$(dirname "$0")"
dropdb --if-exists exam_seating_test && createdb exam_seating_test
psql -q -v ON_ERROR_STOP=1 -d exam_seating_test -f 00_stubs.sql
psql -q -v ON_ERROR_STOP=1 -d exam_seating_test -f ../../migrations/20261217120000_exam_seating_from_school_design.sql
psql -v ON_ERROR_STOP=1 -d exam_seating_test -f 01_publish_and_revise.test.sql 2>&1 | grep -E "PASS|FAIL|ERROR|ALL EXAM SEATING TESTS PASSED"
