#!/usr/bin/env bash
# Needs a local Postgres that this user may create databases in. Never point it at the live project.
set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"; db="${1:-academic_year_test}"
psql -d postgres -qc "drop database if exists $db with (force)" -c "create database $db"
"$dir/setup.sh" "$db"
psql -d "$db" -q -f "$dir/10_tests.sql"

# The same on a database where WhatsApp Business was never set up, and then with WhatsApp set up afterwards
psql -d postgres -qc "drop database if exists ${db}_nw with (force)" -c "create database ${db}_nw"
SKIP='20261215100000_*' "$dir/setup.sh" "${db}_nw"
psql -d "${db}_nw" -q -v ON_ERROR_STOP=1 -c "do \$\$ begin
 if to_regprocedure('public.whatsapp_run_scheduled_automations()') is not null then raise exception 'WhatsApp should be missing here'; end if;
 if not exists (select 1 from pg_proc where proname like 'academic\_year\_%') then raise exception 'Academic Year needs WhatsApp'; end if; end \$\$"
psql -d "${db}_nw" -q -f "$dir/10_tests.sql"
sed -E '/create extension if not exists (pg_cron|pg_net)/Id' "$dir/../../migrations/20261215100000_whatsapp_business_platform.sql" | psql -d "${db}_nw" -q -o /dev/null -v ON_ERROR_STOP=1 2>&1 | grep -v NOTICE || true
psql -d "${db}_nw" -q -v ON_ERROR_STOP=1 -c "do \$\$ begin
 if position('private.ay_standard_in(' in pg_get_functiondef('public.whatsapp_run_scheduled_automations()'::regprocedure)) = 0 then raise exception 'WhatsApp set up later still uses the class of today'; end if;
 raise notice 'WhatsApp set up after Academic Year: ok'; end \$\$"
