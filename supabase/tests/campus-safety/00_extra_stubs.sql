-- Extra stand-ins for Campus Safety tests. NOT a migration.
alter table public.school_design_projects add column if not exists revision integer not null default 1;
create function net.http_post(url text, headers jsonb default '{}', body jsonb default '{}', timeout_milliseconds int default 1000) returns bigint language sql as $$ select 1::bigint $$;
-- The SMS module has its own test suite; these stand-ins only show what the safety alerts ask of it.
create table public.test_sms_on(school_id text primary key);
create function private.sms_event_kind(p_event text) returns text language sql immutable set search_path='' as $$ select case p_event when 'general.event_reminder' then 'manual' else null end $$;
create function private.sms_automation_on(p_school_id text, p_event_key text) returns boolean language sql stable security definer set search_path='' as $$ select exists (select 1 from public.test_sms_on where school_id = p_school_id) and p_event_key = 'general.safety_alert' $$;
alter table public.sms_message_logs add column if not exists failure_reason text;
create function private.sms_enqueue(p_school_id text, p_event_key text, p_idempotency_key text, p_phone text, p_recipient_name text, p_ctx jsonb, p_source_type text default null, p_source_id text default null, p_template_id uuid default null, p_triggered_by uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$ declare v uuid; begin insert into public.sms_message_logs(school_id, status) values (p_school_id, 'queued') returning id into v; return v; end $$;
