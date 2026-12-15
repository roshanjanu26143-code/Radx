Run on a scratch Postgres 15+ (never on production):

    createdb wa_test
    psql -d wa_test -f 00_supabase_stubs.sql      # minimal auth/vault/cron + Acadamix tables
    grep -v "pg_cron;\|pg_net;" ../../migrations/20261215100000_whatsapp_business_platform.sql | psql -d wa_test -v ON_ERROR_STOP=1
    psql -d wa_test -f 01_multi_school_security.test.sql   # ends with "ALL TESTS PASSED"
