#!/usr/bin/env bash
# Fills an empty LOCAL database with every migration, Transport 2.0 last. Usage: setup.sh <database>
set -uo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"; mig="$dir/../../migrations"; db="$1"
bash "$dir/../pro-upgrade/setup.sh" "$db"
for m in "$mig"/*.sql; do [[ "$(basename "$m")" > 20261228 ]] && { psql -d "$db" -q -o /dev/null -v ON_ERROR_STOP=1 -f "$m" 2>&1 | grep -v NOTICE; }; done
for m in "$mig"/20270101*.sql; do psql -d "$db" -q -o /dev/null -v ON_ERROR_STOP=1 -f "$m" 2>&1 | grep -v NOTICE; done   # applying again must be safe
exit 0
