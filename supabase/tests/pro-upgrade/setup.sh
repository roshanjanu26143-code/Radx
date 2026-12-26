#!/usr/bin/env bash
# Fills an empty local database with the platform stand-ins and every real migration before this upgrade. Usage: setup.sh <database>
set -uo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"; mig="$dir/../../migrations"; db="$1"
psql -d "$db" -q -c "alter database \"$db\" set search_path = public, extensions" 
psql -d "$db" -q -v ON_ERROR_STOP=1 -f "$dir/00_platform.sql" -f "$dir/05_untracked_live_objects.sql" 2>&1 | grep ERROR
for m in "$mig"/*.sql; do
 b="$(basename "$m")"; [[ "$b" > 20261228 ]] && continue
 [[ -n "${SKIP:-}" && "$b" == $SKIP ]] && continue   # a live project may not have every connector
 # these three files cannot run as written on an empty database; what they add is created below or by a later file
 case "$b" in 20261124081247_*|20261125180000_*) continue;; esac
 [[ "$b" == 20261217120000_exam_seating* ]] && psql -d "$db" -q -v ON_ERROR_STOP=1 -f "$dir/06_untracked_seat_table.sql" 2>&1 | grep ERROR
 # pgvector, pg_cron and pg_net are not part of plain Postgres
 sed -E '/create extension if not exists (pg_cron|pg_net|vector)/Id; s/extensions\.vector\(384\)/text/g; s/extensions\.vector,/text,/g; /using hnsw/d' "$m" | psql -d "$db" -q 2>&1 | grep ERROR | grep -v 'text extensions.<=> text\|ai_internal_match_chunks\|syntax error at or near "with"' | sed "s|^|$b: |"
 [[ "$b" == 20261124141300_* ]] && psql -d "$db" -q -f "$mig/20261124081247_add_multi_model_gps_device_profiles.sql" 2>&1 | grep ERROR
done
exit 0
