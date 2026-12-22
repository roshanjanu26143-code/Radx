#!/usr/bin/env bash
# Runs the admission documents migration tests on a throwaway LOCAL Postgres 15+ database (never the live project).
# Uses the standard PGHOST/PGPORT/PGUSER environment variables, e.g.:
#   PGHOST=localhost PGPORT=5432 PGUSER=postgres supabase/tests/admission-documents/run.sh
set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"
db="docs_test_$$"
psql -d postgres -qc "create database $db"
trap 'psql -d postgres -qc "drop database if exists $db" >/dev/null' EXIT
psql -d "$db" -q -v ON_ERROR_STOP=1 -f "$dir/00_local_stubs.sql"
psql -d "$db" -q -v ON_ERROR_STOP=1 -f "$dir/../../migrations/20261222120000_admission_person_documents.sql" 2>&1 | grep -v NOTICE || true
psql -d "$db" -q -v ON_ERROR_STOP=1 -f "$dir/10_access_tests.sql" 2>&1 | grep -E "ok |FAIL|ERROR|PASSED"
