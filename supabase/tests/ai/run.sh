#!/usr/bin/env bash
# Runs the AI platform SQL suite on a scratch Postgres 16 with pgvector (never production).
# Usage: PGHOST=... PGPORT=... PGUSER=postgres ./run.sh
set -euo pipefail
cd "$(dirname "$0")"
dropdb --if-exists ai_test && createdb ai_test
psql -q -v ON_ERROR_STOP=1 -d ai_test -f 00_supabase_stubs.sql
psql -q -v ON_ERROR_STOP=1 -d ai_test -f ../../migrations/20261215130000_acadamix_ai_platform.sql
psql -q -v ON_ERROR_STOP=1 -d ai_test -f ../../migrations/20261215180000_acadamix_ai_gemini_free.sql
psql -v ON_ERROR_STOP=1 -d ai_test -f 01_multi_school_isolation.test.sql 2>&1 | grep -E "PASS|FAIL|ERROR|ALL TESTS PASSED"
psql -q -v ON_ERROR_STOP=1 -d ai_test -f ../../migrations/20261216170000_acadamix_ai_simple_default_on.sql
psql -v ON_ERROR_STOP=1 -d ai_test -f 02_simple_default_on.test.sql 2>&1 | grep -E "PASS|FAIL|ERROR|ALL SIMPLE-MODE TESTS PASSED"
psql -q -v ON_ERROR_STOP=1 -d ai_test -f ../../migrations/20261216190000_acadamix_ai_registrations.sql
psql -v ON_ERROR_STOP=1 -d ai_test -f 03_registrations.test.sql 2>&1 | grep -E "PASS|FAIL|ERROR|ALL REGISTRATION TESTS PASSED"
psql -q -v ON_ERROR_STOP=1 -d ai_test -f ../../migrations/20261216200000_acadamix_ai_teacher_access.sql
psql -v ON_ERROR_STOP=1 -d ai_test -f 04_teacher_access.test.sql 2>&1 | grep -E "PASS|FAIL|ERROR|ALL TEACHER TESTS PASSED"
