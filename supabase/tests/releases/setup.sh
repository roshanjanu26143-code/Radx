#!/usr/bin/env bash
# Fills an empty local database with the stand-ins and migrations the website and releases need. Usage: setup.sh <database>
set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"; mig="$dir/../../migrations"; db="$1"
run() { psql -d "$db" -q -v ON_ERROR_STOP=1 "$@" 2>&1 | grep -v NOTICE || [ "${PIPESTATUS[0]}" -eq 0 ]; }
run -f "$dir/../control-center/00_local_stubs.sql" -f "$dir/../subscriptions/00_extra_stubs.sql" -c "alter table storage.buckets add column if not exists allowed_mime_types text[]"
for m in 20261218090000_radx_control_center_core 20261218090100_radx_control_center_events 20261218090200_radx_control_center_rpcs 20261222090000_radx_control_center_security_hardening \
  20261223090000_subscription_core 20261223090100_subscription_engine 20261223090200_subscription_admin; do run -f "$mig/$m.sql"; done
for i in 1 2; do for m in 20261225090000_radx_releases 20261225090100_radx_website 20261226100000_radx_website_products 20261227090000_radx_website_design; do run -1 -f "$mig/$m.sql"; done; done   # applying again must be safe
