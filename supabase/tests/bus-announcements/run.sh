#!/usr/bin/env bash
# Announcements, voice history and transport packages. Needs a local Postgres that this user may create databases in. Never point it at the live project.
set -euo pipefail
[ "$(TZ=Asia/Kolkata date +%H)" != 23 ] || { echo "Run this before 23:00 or after midnight, Indian time."; exit 2; }
dir="$(cd "$(dirname "$0")" && pwd)"; db="${1:-bus_announcements_test}"
psql -d postgres -qc "drop database if exists $db with (force)" -c "create database $db"
"$dir/../transport-2/setup.sh" "$db"
out="$(psql -d "$db" -q -f "$dir/10_tests.sql" 2>&1)" || { echo "$out"; exit 1; }
echo "$out"
if grep -q WARNING <<<"$out"; then echo "FAILED: the trip engine reported a problem"; exit 1; fi
