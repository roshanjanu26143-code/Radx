-- Subscription, pricing and billing (2/3): entitlement engine, server-side limits, pricing, checkout, lifecycle, school RPCs.
-- Needs 20261223090000_subscription_core.

------------------------------------------------------------------------------
-- 1. Status and entitlements (single source of truth)
------------------------------------------------------------------------------
-- The real status is worked out from dates every time, so access never depends on a scheduled job having run.
create or replace function private.sub_status(s public.school_subscriptions, p_at timestamptz default now())
returns text language sql stable security definer set search_path = '' as $$
 select case
  when s.id is null then 'none'
  when s.status = 'suspended' or exists(select 1 from public.school_tenants t where t.school_id = s.school_id and t.account_status = 'suspended') then 'suspended'
  when s.status = 'trial' then case when s.trial_ends_at is null or s.trial_ends_at > p_at then 'trial' else 'expired' end
  when s.status in ('active','past_due','grace_period','cancellation_scheduled') then
   case when s.current_period_end is null or s.current_period_end > p_at then case when s.status = 'cancellation_scheduled' then s.status else 'active' end
        when s.status = 'cancellation_scheduled' then 'cancelled'
        when coalesce(s.grace_ends_at, s.current_period_end + make_interval(days => (select grace_days from public.subscription_settings where id))) > p_at
          then case when s.status = 'past_due' then 'past_due' else 'grace_period' end
        else 'expired' end
  else s.status end;
$$;

create or replace function private.sub_entitlements(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.school_subscriptions; v public.subscription_plan_versions; p public.subscription_plans; cfg public.subscription_settings;
        v_status text; v_access boolean; v_write boolean; v_features jsonb; v_limits jsonb; v_addons jsonb;
begin
 select * into s from public.school_subscriptions where school_id = p_school_id;
 if s.id is null then
  return jsonb_build_object('school_id', p_school_id, 'status', 'none', 'has_access', false, 'can_write', false, 'enforcement', 'enforce',
    'features', '{}'::jsonb, 'limits', '{}'::jsonb, 'addons', '[]'::jsonb, 'expiry_allowed', '[]'::jsonb);
 end if;
 select * into v from public.subscription_plan_versions where id = s.plan_version_id;
 select * into p from public.subscription_plans where id = s.plan_id;
 select * into cfg from public.subscription_settings where id;
 v_status := private.sub_status(s);
 v_access := v_status in ('trial','active','past_due','grace_period','cancellation_scheduled') or (coalesce(s.access_until > now(), false) and v_status <> 'suspended');
 v_write := v_access or (v_status <> 'suspended' and cfg.expiry_mode = 'full');

 -- plan features, plus add-ons, then RADX's own changes for this school win
 select coalesce(jsonb_object_agg(c.feature_key, coalesce(cu.feature_enabled, ad.on_addon, pf.is_enabled, false)), '{}'::jsonb) into v_features
 from public.subscription_feature_catalog c
 left join public.subscription_plan_features pf on pf.version_id = v.id and pf.feature_key = c.feature_key
 left join lateral (select true as on_addon from public.school_subscription_addons a join public.subscription_addon_versions av on av.id = a.addon_version_id
   where a.school_id = p_school_id and a.status = 'active' and (a.ends_at is null or a.ends_at > now()) and c.feature_key = any(av.grant_features) limit 1) ad on true
 left join public.custom_school_entitlements cu on cu.school_id = p_school_id and cu.status = 'active' and cu.feature_key = c.feature_key and (cu.valid_until is null or cu.valid_until > now());

 select coalesce(jsonb_object_agg(x.limit_key, jsonb_build_object('name', x.name, 'unit', x.unit, 'configured', x.configured, 'unlimited', x.unlimited, 'value', x.val)), '{}'::jsonb) into v_limits
 from (
  select c.limit_key, c.name, c.unit,
   coalesce(cs.id is not null, false) or old.v is not null or pl.limit_key is not null as configured,
   case when cs.id is not null then cs.is_unlimited when old.v is not null then false else coalesce(pl.is_unlimited, false) end as unlimited,
   case when cs.id is not null then cs.limit_value when old.v is not null then old.v
        when pl.is_unlimited then null when pl.limit_key is null then null
        else pl.limit_value + coalesce(ad.extra,0) + coalesce(ca.limit_value,0) + case when c.limit_key = 'storage_bytes' then coalesce(t.storage_extra_bytes,0) else 0 end end as val
  from public.subscription_limit_catalog c
  join public.school_tenants t on t.school_id = p_school_id
  left join public.subscription_plan_limits pl on pl.version_id = v.id and pl.limit_key = c.limit_key
  left join public.custom_school_entitlements cs on cs.school_id = p_school_id and cs.status = 'active' and cs.limit_key = c.limit_key and cs.limit_mode = 'set' and (cs.valid_until is null or cs.valid_until > now())
  left join public.custom_school_entitlements ca on ca.school_id = p_school_id and ca.status = 'active' and ca.limit_key = c.limit_key and ca.limit_mode = 'add' and (ca.valid_until is null or ca.valid_until > now())
  -- limits already set per school in the Control Center before this module existed
  left join lateral (select case c.limit_key when 'students' then l.student_limit::bigint when 'staff_accounts' then l.user_limit::bigint when 'storage_bytes' then l.storage_limit_bytes
     when 'ai_tokens_month' then l.ai_monthly_tokens when 'sms_month' then l.sms_monthly::bigint end as v from public.platform_school_limits l where l.school_id = p_school_id) old on true
  left join lateral (select sum((av.grant_limits->>c.limit_key)::bigint * a.quantity)::bigint as extra from public.school_subscription_addons a
     join public.subscription_addon_versions av on av.id = a.addon_version_id
     where a.school_id = p_school_id and a.status = 'active' and (a.ends_at is null or a.ends_at > now()) and av.grant_limits ? c.limit_key) ad on true
 ) x;

 select coalesce(jsonb_agg(jsonb_build_object('code', a2.code, 'name', av.name, 'quantity', a.quantity, 'monthly_price_paise', a.monthly_price_paise, 'ends_at', a.ends_at, 'basis', a.billing_basis) order by a2.sort_order), '[]') into v_addons
 from public.school_subscription_addons a join public.subscription_addon_versions av on av.id = a.addon_version_id join public.subscription_addons a2 on a2.id = a.addon_id
 where a.school_id = p_school_id and a.status = 'active' and (a.ends_at is null or a.ends_at > now());

 return jsonb_build_object('school_id', p_school_id, 'subscription_id', s.id, 'plan_code', p.code, 'plan_name', v.name, 'plan_version', v.version_no, 'status', v_status,
  'has_access', v_access, 'can_write', v_write, 'enforcement', s.enforcement, 'expiry_mode', cfg.expiry_mode,
  'expiry_allowed', case when cfg.expiry_mode = 'limited' then to_jsonb(cfg.expiry_allowed_features) else '[]'::jsonb end,
  'features', v_features, 'limits', v_limits, 'addons', v_addons,
  'billing_interval', s.billing_interval, 'price_paise', s.price_paise, 'currency', s.currency, 'gst_rate_bp', v.gst_rate_bp, 'gst_enabled', cfg.gst_enabled,
  'trial_ends_at', s.trial_ends_at, 'current_period_start', s.current_period_start, 'current_period_end', s.current_period_end,
  'grace_ends_at', case when s.current_period_end is not null then coalesce(s.grace_ends_at, s.current_period_end + make_interval(days => cfg.grace_days)) end,
  'access_until', s.access_until);
end; $$;

-- Same answer, kept for the length of one database transaction (bulk writes would otherwise recompute it per row).
create or replace function private.sub_entitlements_tx(p_school_id text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_key text := 'radx.sub_'||md5(coalesce(p_school_id,'')); v text;
begin
 v := nullif(current_setting(v_key, true), '');
 if v is not null then return v::jsonb; end if;
 v := private.sub_entitlements(p_school_id)::text;
 perform set_config(v_key, v, true);
 return v::jsonb;
end; $$;

-- Reason a feature is refused, or null when it is allowed.
create or replace function private.sub_feature_block(e jsonb, p_feature text)
returns text language sql immutable set search_path = '' as $$
 select case
  when not coalesce((e->'features'->>p_feature)::boolean, false) then 'not_in_plan'
  when not (e->>'can_write')::boolean and not (e->'expiry_allowed') ? p_feature then 'no_access'
 end;
$$;

------------------------------------------------------------------------------
-- 2. Usage (always counted from the real rows)
------------------------------------------------------------------------------
-- Counting policy: a person counts while the record exists and its details.status is empty or not in
-- subscription_settings.inactive_statuses. Archived, transferred, left and inactive people do not count.
create or replace function private.sub_person_counts(p_details jsonb)
returns boolean language sql stable security definer set search_path = '' as $$
 select not (lower(btrim(coalesce(p_details->>'status',''))) = any(select unnest(inactive_statuses) from public.subscription_settings where id));
$$;
create or replace function private.sub_month_start() returns timestamptz language sql stable set search_path = '' as $$
 select date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
$$;
create or replace function private.sub_used(p_school_id text, p_limit text)
returns bigint language plpgsql stable security definer set search_path = '' as $$
declare n bigint; v_off text[];
begin
 if p_limit in ('students','staff_records') then
  select inactive_statuses into v_off from public.subscription_settings where id;
  select count(*) into n from public.school_people where school_id = p_school_id and (record_type = 'Student') = (p_limit = 'students')
   and not (lower(btrim(coalesce(details->>'status',''))) = any(v_off));
 elsif p_limit = 'staff_accounts' then select count(*) into n from public.school_user_roles where school_id = p_school_id and status = 'active';
 elsif p_limit = 'storage_bytes' then n := private.cc_school_storage(p_school_id);
 elsif p_limit = 'ai_requests_month' then select count(*) into n from public.ai_usage_logs where school_id = p_school_id and request_kind = 'chat' and status in ('success','stopped','error') and created_at >= private.sub_month_start();
 elsif p_limit = 'ai_tokens_month' then select coalesce(sum(coalesce(input_tokens,0)+coalesce(output_tokens,0)),0) into n from public.ai_usage_logs where school_id = p_school_id and created_at >= private.sub_month_start();
 elsif p_limit = 'sms_month' then select coalesce(sum(queued),0) into n from public.sms_usage where school_id = p_school_id and month = (private.sub_month_start() at time zone 'Asia/Kolkata')::date;
 elsif p_limit = 'campuses' then n := 1;
 else n := null; end if;
 return n;
end; $$;
create or replace function private.sub_limit_check(p_school_id text, p_limit text, p_adding bigint, e jsonb default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare l jsonb; v_used bigint; v_max bigint; v_ok boolean;
begin
 e := coalesce(e, private.sub_entitlements(p_school_id));
 l := e->'limits'->p_limit; v_used := private.sub_used(p_school_id, p_limit); v_max := (l->>'value')::bigint;
 v_ok := l is null or not coalesce((l->>'configured')::boolean,false) or coalesce((l->>'unlimited')::boolean,false) or v_used is null or v_used + greatest(coalesce(p_adding,0),0) <= v_max;
 return jsonb_build_object('allowed', v_ok, 'limit_key', p_limit, 'name', l->>'name', 'used', v_used, 'limit', v_max, 'unlimited', coalesce((l->>'unlimited')::boolean,false),
  'remaining', case when v_max is not null and v_used is not null then greatest(v_max - v_used, 0) end, 'plan_name', e->>'plan_name');
end; $$;
create or replace function private.sub_usage(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare e jsonb := private.sub_entitlements(p_school_id);
begin
 return (select coalesce(jsonb_object_agg(c.limit_key, jsonb_build_object('name', c.name, 'unit', c.unit, 'used', u.used, 'limit', (e->'limits'->c.limit_key->>'value')::bigint,
   'unlimited', coalesce((e->'limits'->c.limit_key->>'unlimited')::boolean,false), 'configured', coalesce((e->'limits'->c.limit_key->>'configured')::boolean,false),
   'percent', case when (e->'limits'->c.limit_key->>'value')::bigint > 0 and u.used is not null then round(u.used * 100.0 / (e->'limits'->c.limit_key->>'value')::bigint, 1) end)), '{}'::jsonb)
  from public.subscription_limit_catalog c, lateral (select private.sub_used(p_school_id, c.limit_key) as used) u);
end; $$;

------------------------------------------------------------------------------
-- 3. Enforcement on writes
------------------------------------------------------------------------------
create or replace function private.sub_event(p_school text, p_type text, p_actor text, p_actor_id uuid, p_details jsonb, p_dedupe text default null)
returns void language sql security definer set search_path = '' as $$
 insert into public.subscription_events(school_id, event_type, actor_type, actor_id, details, dedupe_key)
 values (p_school, p_type, p_actor, p_actor_id, coalesce(p_details,'{}'::jsonb), p_dedupe) on conflict (dedupe_key) do nothing;
$$;
-- Refuse, or only record it when the school is in monitor mode (schools that existed before this module start there).
create or replace function private.sub_refuse(e jsonb, p_code text, p_key text, p_message text, p_detail jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
 if e->>'enforcement' = 'monitor' then
  perform private.sub_event(e->>'school_id', 'monitor.would_block', 'system', auth.uid(), p_detail || jsonb_build_object('code', p_code, 'key', p_key),
    'monitor:'||(e->>'school_id')||':'||p_key||':'||p_code||':'||to_char(now() at time zone 'Asia/Kolkata','YYYYMMDD'));
  return;
 end if;
 raise exception using errcode = 'P0001', message = p_message, detail = (p_detail || jsonb_build_object('code', p_code, 'key', p_key))::text, hint = 'subscription';
end; $$;
create or replace function private.sub_require_feature(p_school_id text, p_feature text, e jsonb default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_block text; v_name text;
begin
 e := coalesce(e, private.sub_entitlements_tx(p_school_id));
 v_block := private.sub_feature_block(e, p_feature);
 if v_block is null then return; end if;
 select name into v_name from public.subscription_feature_catalog where feature_key = p_feature;
 if v_block = 'not_in_plan' then
  perform private.sub_refuse(e, 'feature_not_in_plan', p_feature, coalesce(v_name, p_feature)||' is not included in your '||coalesce(e->>'plan_name','current')||' plan. The school Admin can change the plan in Settings, Subscription & Billing.', jsonb_build_object('plan', e->>'plan_code'));
 else
  perform private.sub_refuse(e, 'subscription_inactive', p_feature, case e->>'status' when 'payment_pending' then 'This plan is waiting for payment.' when 'suspended' then 'This school is suspended.' else 'Your Acadamix subscription has ended.' end
    ||' Your data is safe and can still be viewed. The school Admin can renew in Settings, Subscription & Billing.', jsonb_build_object('status', e->>'status'));
 end if;
end; $$;
create or replace function private.sub_require_limit(p_school_id text, p_limit text, p_adding bigint, e jsonb default null)
returns void language plpgsql security definer set search_path = '' as $$
declare c jsonb;
begin
 e := coalesce(e, private.sub_entitlements_tx(p_school_id));
 c := private.sub_limit_check(p_school_id, p_limit, p_adding, e);
 if (c->>'allowed')::boolean then return; end if;
 perform private.sub_refuse(e, 'limit_reached', p_limit, 'Limit reached: '||lower(c->>'name')||'. Your '||coalesce(e->>'plan_name','current')||' plan allows '||(c->>'limit')||' and '||(c->>'used')
   ||' are in use. Existing records are not affected. The school Admin can upgrade in Settings, Subscription & Billing.', c);
end; $$;

-- Database jobs (no signed-in caller) and Edge Function bookkeeping updates are not user actions and are never stopped here.
create or replace function private.sub_is_background(p_op text)
returns boolean language sql stable set search_path = '' as $$
 select nullif(current_setting('request.jwt.claims', true),'') is null or (p_op = 'UPDATE' and coalesce(auth.jwt()->>'role','') = 'service_role');
$$;
create or replace function private.sub_guard_write()
returns trigger language plpgsql security definer set search_path = '' as $$
declare f text;
begin
 if private.sub_is_background(tg_op) then return new; end if;
 foreach f in array tg_argv loop perform private.sub_require_feature(new.school_id, f); end loop;
 return new;
end; $$;

create or replace function private.sub_guard_people()
returns trigger language plpgsql security definer set search_path = '' as $$
declare e jsonb; v_limit text; v_counts boolean;
begin
 if private.sub_is_background('INSERT') then return new; end if;
 v_limit := case when new.record_type = 'Student' then 'students' else 'staff_records' end;
 e := private.sub_entitlements_tx(new.school_id);
 perform private.sub_require_feature(new.school_id, case v_limit when 'students' then 'admission.students' else 'admission.employees' end, e);
 v_counts := private.sub_person_counts(new.details);
 if v_counts and (tg_op = 'INSERT' or not private.sub_person_counts(old.details) or (old.record_type = 'Student') <> (new.record_type = 'Student')) then
  -- one admission at a time per school while counting, so two people cannot both take the last place
  perform pg_advisory_xact_lock(hashtextextended('radx_sub_people:'||new.school_id, 0));
  perform private.sub_require_limit(new.school_id, v_limit, 1, e);
 end if;
 return new;
end; $$;
create or replace trigger sub_guard_people before insert or update of details, record_type on public.school_people for each row execute function private.sub_guard_people();

create or replace function private.sub_guard_staff_accounts()
returns trigger language plpgsql security definer set search_path = '' as $$
declare e jsonb;
begin
 if private.sub_is_background('INSERT') or new.status <> 'active' or (tg_op = 'UPDATE' and old.status = 'active') then return new; end if;
 e := private.sub_entitlements_tx(new.school_id);
 perform private.sub_require_feature(new.school_id, 'settings.users', e);
 perform pg_advisory_xact_lock(hashtextextended('radx_sub_accounts:'||new.school_id, 0));
 perform private.sub_require_limit(new.school_id, 'staff_accounts', 1, e);
 return new;
end; $$;
create or replace trigger sub_guard_staff_accounts before insert or update of status on public.school_user_roles for each row execute function private.sub_guard_staff_accounts();

-- SMS: messages already set up on a school's connection stop when the plan no longer includes the connector.
create or replace function private.sub_sms_block(p_school_id text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare e jsonb := private.sub_entitlements(p_school_id);
begin
 if e->>'enforcement' = 'monitor' then return null; end if;
 if private.sub_feature_block(e, 'connectors.sms') is not null then return 'SMS is not included in the current subscription'; end if;
 if not (private.sub_limit_check(p_school_id, 'sms_month', 1, e)->>'allowed')::boolean then return 'Monthly SMS allowance of the plan is used'; end if;
 return null;
end; $$;
create or replace function private.sub_guard_sms_message()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v text;
begin
 if tg_table_name = 'sms_message_queue' then
  if exists (select 1 from public.sms_message_logs m where m.id = new.message_id and m.status = 'cancelled') then return null; end if;
  return new;
 end if;
 if new.status = 'queued' then
  v := private.sub_sms_block(new.school_id);
  if v is not null then new.status := 'cancelled'; new.failure_reason := v; new.failed_at := now(); end if;
 end if;
 return new;
end; $$;

-- Attach the guards to the tables that exist. Safe to run again, for example after the WhatsApp module is installed.
create or replace function private.sub_attach_guards()
returns integer language plpgsql security definer set search_path = '' as $$
declare r record; n integer := 0;
begin
 for r in select * from (values
  ('school_person_documents','insert','admission.documents'),
  ('school_academic_subjects','insert or update','academic.subjects'),
  ('school_academic_timetable','insert or update','academic.timetable'),
  ('school_timetable_periods','insert or update','academic.timetable'),
  ('school_timetable_rooms','insert or update','academic.timetable'),
  ('school_timetable_generation_runs','insert','academic.timetable_advanced'),
  ('school_timetable_fixed_blocks','insert or update','academic.timetable_advanced'),
  ('school_timetable_proxy_assignments','insert','academic.timetable_advanced'),
  ('school_exam_schedules','insert or update','academic.exams'),
  ('school_exam_plan_runs','insert','academic.exams_advanced'),
  ('school_exam_plan_allocations','insert','academic.exams_advanced'),
  ('school_exam_marks','insert or update','academic.marks'),
  ('school_attendance_sessions','insert or update','academic.attendance'),
  ('school_attendance_marks','insert or update','academic.attendance'),
  ('school_teacher_attendance','insert or update','academic.attendance'),
  ('school_exam_seat_assignments','insert or update','academic.seat_allotment'',''school_design.exam_seating'),
  ('school_exam_seat_publications','insert','academic.seat_allotment'',''school_design.exam_seating'),
  ('school_transport_routes','insert or update','transport.management'),
  ('school_transport_stops','insert or update','transport.management'),
  ('school_transport_buses','insert or update','transport.management'),
  ('school_transport_allotments','insert or update','transport.management'),
  ('school_bus_gps_devices','insert or update','transport.live_tracking'),
  ('school_teacher_class_assignments','insert or update','peoples.teacher_allotment'),
  ('school_announcements','insert or update','peoples.announcements'),
  ('school_fee_structures','insert or update','finance.fee_structures'),
  ('school_fee_payments','insert or update','finance.fees'),
  ('school_role_access_templates','insert or update','settings.permissions_advanced'),
  ('school_design_projects','insert or update','school_design.workspace'),
  ('school_design_versions','insert','school_design.workspace'),
  ('ai_documents','insert','ai.documents'),
  ('ai_action_requests','insert','ai.record_creation'),
  ('sms_connections','insert','connectors.sms'),
  ('sms_provider_accounts','insert','connectors.sms'),
  ('whatsapp_connections','insert','connectors.whatsapp'),
  ('whatsapp_onboarding_sessions','insert','connectors.whatsapp')
 ) as x(tab, ops, feats) loop
  if to_regclass('public.'||r.tab) is not null then
   execute format('create or replace trigger sub_guard_write before %s on public.%I for each row execute function private.sub_guard_write(''%s'')', r.ops, r.tab, r.feats);
   n := n + 1;
  end if;
 end loop;
 if to_regclass('public.sms_message_logs') is not null and to_regclass('public.sms_message_queue') is not null then
  create or replace trigger sub_guard_sms_message before insert on public.sms_message_logs for each row execute function private.sub_guard_sms_message();
  create or replace trigger sub_guard_sms_message before insert on public.sms_message_queue for each row execute function private.sub_guard_sms_message();
 end if;
 return n;
end; $$;
select private.sub_attach_guards();

-- Storage: uploads stop when the allowance is used. A file is refused before it is stored when its size is known;
-- otherwise the upload that crosses the line completes and the next one is refused.
create or replace function private.sub_can_upload(p_path text, p_metadata jsonb)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare v_school text := split_part(p_path,'/',1); e jsonb; c jsonb; v_size bigint;
begin
 if not exists (select 1 from public.school_tenants where school_id = v_school) then return true; end if;  -- other policies decide
 e := private.sub_entitlements_tx(v_school);
 if e->>'enforcement' = 'monitor' then return true; end if;
 if not (e->>'can_write')::boolean then return false; end if;
 v_size := greatest(coalesce(nullif(regexp_replace(coalesce(p_metadata->>'size', p_metadata->>'contentLength',''),'[^0-9]','','g'),'')::bigint, 1), 1);
 c := private.sub_limit_check(v_school, 'storage_bytes', v_size, e);
 return (c->>'allowed')::boolean;
end; $$;
drop policy if exists radx_subscription_storage_limit on storage.objects;
create policy radx_subscription_storage_limit on storage.objects as restrictive for insert to authenticated with check (private.sub_can_upload(name, metadata));

-- AI: the existing quota function (already called before every AI request) also applies the plan.
do $$ begin
 if to_regprocedure('public.ai_internal_check_quota(text,uuid)') is not null and to_regprocedure('private.ai_platform_quota(text,uuid)') is null then
  alter function public.ai_internal_check_quota(text,uuid) set schema private;
  alter function private.ai_internal_check_quota(text,uuid) rename to ai_platform_quota;
 end if;
end $$;
do $$ begin
 if to_regprocedure('private.ai_platform_quota(text,uuid)') is null then return; end if;
 execute $f$
 create or replace function public.ai_internal_check_quota(p_school_id text, p_user_id uuid)
 returns jsonb language plpgsql stable security definer set search_path = '' as $b$
 declare q jsonb := private.ai_platform_quota(p_school_id, p_user_id); e jsonb := private.sub_entitlements(p_school_id); v_reason text;
 begin
  if e->>'enforcement' = 'monitor' then return q; end if;
  if private.sub_feature_block(e, 'ai.assistant') is not null then v_reason := 'plan_not_included';
  elsif not (private.sub_limit_check(p_school_id, 'ai_requests_month', 1, e)->>'allowed')::boolean
     or not (private.sub_limit_check(p_school_id, 'ai_tokens_month', 1, e)->>'allowed')::boolean then v_reason := 'plan_allowance_used'; end if;
  if v_reason is null then return q; end if;
  return q || jsonb_build_object('allowed', false, 'reason', v_reason);
 end; $b$;
 $f$;
 revoke all on function private.ai_platform_quota(text,uuid) from public, anon, authenticated;
 revoke all on function public.ai_internal_check_quota(text,uuid) from public, anon, authenticated;
 grant execute on function public.ai_internal_check_quota(text,uuid) to service_role;
end $$;

------------------------------------------------------------------------------
-- 4. Notifications to the school
------------------------------------------------------------------------------
create or replace function private.sub_notify(p_school text, p_kind text, p_severity text, p_title text, p_body text, p_dedupe text)
returns void language plpgsql security definer set search_path = '' as $$
declare cfg jsonb; v_id bigint; v_to text;
begin
 select notifications->p_kind into cfg from public.subscription_settings where id;
 if coalesce((cfg->>'in_app')::boolean, true) then
  insert into public.billing_notifications(school_id, kind, severity, title, body, dedupe_key) values (p_school, p_kind, p_severity, p_title, p_body, p_dedupe)
  on conflict (dedupe_key) do nothing returning id into v_id;
  if v_id is null then return; end if;
 end if;
 -- Email only when RADX switched it on for this message and the email provider is really connected.
 if coalesce((cfg->>'email')::boolean, false) and exists (select 1 from public.platform_integrations where provider = 'resend' and status = 'connected') then
  select coalesce(b.email, t.admin_email) into v_to from public.school_tenants t left join public.subscription_billing_profiles b on b.school_id = t.school_id where t.school_id = p_school;
  if v_to is not null then
   insert into public.platform_email_logs(school_id, category, template_code, recipient, subject, body_text, dedupe_key)
   values (p_school, 'billing', null, v_to, 'Acadamix: '||p_title, p_title||E'\n\n'||p_body, 'billing:'||p_dedupe) on conflict (dedupe_key) do nothing;
  end if;
 end if;
end; $$;

------------------------------------------------------------------------------
-- 5. Keep the existing school_tenants plan fields in step, both ways
------------------------------------------------------------------------------
create or replace function private.sub_mirror_to_tenant()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if coalesce(current_setting('radx.sub_from_tenant', true),'') = 'on' then return new; end if;
 perform set_config('radx.sub_to_tenant', 'on', true);
 update public.school_tenants t set plan_code = (select code from public.subscription_plans where id = new.plan_id),
  plan_status = case new.status when 'trial' then 'trial' when 'payment_pending' then 'pending_payment' when 'cancelled' then 'expired' when 'expired' then 'expired' when 'suspended' then 'expired' else 'active' end,
  plan_selected_at = coalesce(t.plan_selected_at, now()), trial_started_at = new.trial_started_at, trial_ends_at = new.trial_ends_at,
  subscription_started_at = coalesce(new.current_period_start, t.subscription_started_at), subscription_ends_at = new.current_period_end
 where t.school_id = new.school_id;
 perform set_config('radx.sub_to_tenant', '', true);
 perform set_config('radx.sub_'||md5(new.school_id), '', true);
 return new;
end; $$;
create or replace trigger sub_mirror_to_tenant after insert or update on public.school_subscriptions for each row execute function private.sub_mirror_to_tenant();

create or replace function private.sub_touch() returns trigger language plpgsql set search_path = '' as $$ begin new.updated_at := now(); return new; end; $$;
create or replace trigger sub_touch before update on public.school_subscriptions for each row execute function private.sub_touch();

create or replace function private.sub_start_trial(p_school_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare cfg public.subscription_settings; p public.subscription_plans; v public.subscription_plan_versions; v_end timestamptz;
begin
 if exists (select 1 from public.school_subscriptions where school_id = p_school_id) then return; end if;
 select * into cfg from public.subscription_settings where id;
 select * into p from public.subscription_plans where code = cfg.trial_plan_code;
 select * into v from public.subscription_plan_versions where id = p.current_version_id;
 if v.id is null then raise exception 'The trial plan is not configured'; end if;
 v_end := now() + make_interval(days => coalesce(v.trial_days, 14));
 insert into public.school_subscriptions(school_id, plan_id, plan_version_id, status, currency, trial_started_at, trial_ends_at, enforcement)
 values (p_school_id, p.id, v.id, case when cfg.trial_enabled then 'trial' else 'payment_pending' end, v.currency,
   case when cfg.trial_enabled then now() end, case when cfg.trial_enabled then v_end end, cfg.default_enforcement);
 if cfg.trial_enabled then
  insert into public.plan_change_history(school_id, change_type, to_version_id, actor_type) values (p_school_id, 'trial_started', v.id, 'system');
  perform private.sub_event(p_school_id, 'trial.started', 'system', null, jsonb_build_object('ends_at', v_end, 'plan', p.code), 'trial_started:'||p_school_id);
  perform private.sub_notify(p_school_id, 'trial_started', 'success', 'Your free trial has started', 'You can use '||v.name||' until '||to_char(v_end at time zone 'Asia/Kolkata','DD Mon YYYY')||'. You are never charged automatically.', 'trial_started:'||p_school_id);
 end if;
end; $$;

create or replace function private.sub_from_tenant()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_plan public.subscription_plans; v_status text;
begin
 if tg_op = 'INSERT' then perform private.sub_start_trial(new.school_id); return new; end if;
 if coalesce(current_setting('radx.sub_to_tenant', true),'') = 'on' then return new; end if;
 if (new.plan_code, new.plan_status, new.trial_ends_at, new.subscription_ends_at) is not distinct from (old.plan_code, old.plan_status, old.trial_ends_at, old.subscription_ends_at) then return new; end if;
 -- An older screen or function changed the plan fields: carry the change into the subscription.
 select * into v_plan from public.subscription_plans where code = new.plan_code;
 v_status := case new.plan_status when 'trial' then 'trial' when 'pending_payment' then 'payment_pending' when 'expired' then 'expired' when 'active' then 'active' else null end;
 if v_plan.id is null or v_status is null then return new; end if;
 perform set_config('radx.sub_from_tenant', 'on', true);
 update public.school_subscriptions s set plan_id = v_plan.id,
  plan_version_id = case when s.plan_id = v_plan.id then s.plan_version_id else v_plan.current_version_id end,
  status = v_status, trial_started_at = new.trial_started_at, trial_ends_at = new.trial_ends_at,
  current_period_start = case when v_status = 'active' then coalesce(new.subscription_started_at, s.current_period_start, now()) else s.current_period_start end,
  current_period_end = new.subscription_ends_at, grace_ends_at = null,
  billing_basis = case when s.plan_id <> v_plan.id then case when v_status = 'active' then 'complimentary' else 'none' end when v_status = 'active' and s.billing_basis = 'none' then 'complimentary' else s.billing_basis end,
  price_paise = case when s.plan_id = v_plan.id then s.price_paise else 0 end
 where s.school_id = new.school_id;
 perform set_config('radx.sub_from_tenant', '', true);
 perform private.sub_event(new.school_id, 'subscription.changed', 'system', auth.uid(), jsonb_build_object('plan', new.plan_code, 'status', v_status, 'source', 'school record'));
 return new;
end; $$;
create or replace trigger sub_from_tenant after insert or update of plan_code, plan_status, trial_ends_at, subscription_ends_at on public.school_tenants for each row execute function private.sub_from_tenant();

------------------------------------------------------------------------------
-- 6. Prices and quotes (integer paise, server side only)
------------------------------------------------------------------------------
create or replace function private.sub_plan_price(p_school_id text, p_version_id uuid, p_interval text, p_at timestamptz default now())
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r public.subscription_plan_prices; n public.subscription_negotiated_prices; v_plan uuid; v_base bigint; v_net bigint; v_label text; v_months int; d record; v_dis bigint; v_best bigint := 0; v_best_label text;
begin
 select plan_id into v_plan from public.subscription_plan_versions where id = p_version_id;
 select * into r from public.subscription_plan_prices where version_id = p_version_id and billing_interval = p_interval;
 select * into n from public.subscription_negotiated_prices where school_id = p_school_id and plan_id = v_plan and billing_interval = p_interval and status = 'active' and (valid_until is null or valid_until > p_at);
 if n.id is not null then v_base := n.amount_paise; v_net := n.amount_paise; v_months := n.months; v_label := 'Agreed price';
 elsif r.version_id is null or not r.is_enabled or r.amount_paise is null then return null;
 else
  v_base := r.amount_paise; v_months := r.months; v_net := r.amount_paise;
  if r.promo_amount_paise is not null and p_at >= r.promo_starts_at and p_at < r.promo_ends_at then v_net := least(r.promo_amount_paise, v_base); v_label := 'Promotional price';
  elsif r.discount_bp > 0 then v_net := v_base - (v_base * r.discount_bp + 5000) / 10000; v_label := trim(trailing '.' from trim(trailing '0' from (r.discount_bp/100.0)::numeric(6,2)::text))||'% discount'; end if;
 end if;
 -- the best single discount RADX gave this school (never on top of an agreed price)
 if n.id is null and p_school_id is not null then
  for d in select kind, value, reason from public.platform_discounts where school_id = p_school_id and status = 'active' and (valid_until is null or valid_until >= (p_at at time zone 'Asia/Kolkata')::date) loop
   v_dis := least(v_net, case d.kind when 'percent' then round(v_net * d.value / 100)::bigint else round(d.value * 100)::bigint end);
   if v_dis > v_best then v_best := v_dis; v_best_label := case d.kind when 'percent' then trim(trailing '.' from trim(trailing '0' from d.value::text))||'% school discount' else 'School discount' end; end if;
  end loop;
 end if;
 return jsonb_build_object('interval', p_interval, 'months', v_months, 'list_paise', v_base, 'net_paise', v_net - v_best, 'negotiated', n.id is not null,
   'discount_label', nullif(concat_ws(', ', v_label, v_best_label),''));
end; $$;
create or replace function private.sub_tax(p_school_id text, p_taxable bigint, p_rate_bp integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare cfg public.subscription_settings; b public.subscription_billing_profiles; t public.school_tenants; v_state text; v_tax bigint; v_intra boolean;
begin
 select * into cfg from public.subscription_settings where id;
 if not cfg.gst_enabled or p_rate_bp = 0 then
  return jsonb_build_object('rate_bp', 0, 'cgst_paise', 0, 'sgst_paise', 0, 'igst_paise', 0, 'tax_paise', 0, 'note', case when cfg.gst_enabled then 'GST rate is 0%' else 'GST is not charged' end);
 end if;
 select * into b from public.subscription_billing_profiles where school_id = p_school_id;
 select * into t from public.school_tenants where school_id = p_school_id;
 v_state := coalesce(b.state, t.state);
 v_intra := case when b.gstin is not null then left(b.gstin,2) = left(cfg.seller_gstin,2) else lower(btrim(coalesce(v_state,''))) = lower(btrim(cfg.seller_state)) end;
 v_tax := (p_taxable * p_rate_bp + 5000) / 10000;
 return jsonb_build_object('rate_bp', p_rate_bp, 'tax_paise', v_tax,
  'cgst_paise', case when v_intra then v_tax / 2 else 0 end, 'sgst_paise', case when v_intra then v_tax - v_tax / 2 else 0 end, 'igst_paise', case when v_intra then 0 else v_tax end,
  'place_of_supply', v_state, 'note', case when v_intra then 'CGST + SGST' else 'IGST' end);
end; $$;

create or replace function private.sub_plan_open(p public.subscription_plans, p_at timestamptz default now())
returns boolean language sql immutable set search_path = '' as $$
 select p.status = 'published' and p.is_active and p.category <> 'trial' and (p.effective_from is null or p.effective_from <= p_at) and (p.effective_until is null or p.effective_until > p_at);
$$;

-- The one place where a payable amount is calculated. p_addons: [{"code","quantity"}]; null keeps the add-ons the school already has.
create or replace function private.sub_quote(p_school_id text, p_plan_code text, p_interval text, p_addons jsonb default null, p_kind text default null, p_admin boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.school_subscriptions; cfg public.subscription_settings; p public.subscription_plans; v public.subscription_plan_versions; v_cur text; v_kind text; pr jsonb; v_months int;
        a record; av public.subscription_addon_versions; ad public.subscription_addons; v_price bigint; v_amt bigint; v_lines jsonb := '[]'; v_addons jsonb := '[]'; v_sub bigint := 0; v_disc bigint := 0; v_credit bigint := 0;
        v_start timestamptz; v_end timestamptz; v_live boolean; v_old_month numeric; v_new_month numeric; v_total_s numeric; v_left_s numeric; tx jsonb; v_warn jsonb := '[]'; l record; u bigint; v_tax bigint;
begin
 select * into s from public.school_subscriptions where school_id = p_school_id;
 if s.id is null then raise exception 'This school has no subscription record'; end if;
 select * into cfg from public.subscription_settings where id;
 v_cur := private.sub_status(s);
 if v_cur = 'suspended' then raise exception 'This school is suspended. Contact RADX.'; end if;
 v_live := v_cur in ('active','past_due','grace_period','cancellation_scheduled') and s.current_period_end is not null;

 if p_kind = 'addon' then
  if v_cur not in ('active','cancellation_scheduled') or s.current_period_end is null or s.billing_interval is null then raise exception 'Add-ons can be added while a paid plan is active. Buy or renew a plan first.'; end if;
  v_kind := 'addon'; p_interval := s.billing_interval; v_months := s.interval_months; v_start := now(); v_end := s.current_period_end;
  select * into v from public.subscription_plan_versions where id = s.plan_version_id; select * into p from public.subscription_plans where id = s.plan_id;
  if jsonb_array_length(coalesce(p_addons,'[]')) = 0 then raise exception 'Choose an add-on'; end if;
 else
  select * into p from public.subscription_plans where code = p_plan_code;
  if p.id is null then raise exception 'This plan is not available'; end if;
  if v_live and p.id = s.plan_id then
   -- renewal: the school keeps the version it agreed to, unless a change was announced and its notice period is over
   v_kind := 'renewal'; v_start := greatest(s.current_period_end, case when v_cur in ('grace_period','past_due') then s.current_period_end else now() end);
   select * into v from public.subscription_plan_versions where id = case when s.pending_plan_id = p.id and coalesce(s.pending_not_before <= v_start, true) then s.pending_version_id else s.plan_version_id end;
   if not v.renewal_allowed and not p_admin then raise exception 'This plan can no longer be renewed. Choose another plan.'; end if;
   if s.next_attempt_id is not null then raise exception 'The next period is already paid.'; end if;
   if s.current_period_end > now() + make_interval(days => cfg.renewal_window_days) and not p_admin then
    if p_interval is distinct from s.billing_interval then raise exception 'You can change the billing period when you renew, from % days before the renewal date.', cfg.renewal_window_days; end if;
    raise exception 'Renewal opens % days before the renewal date.', cfg.renewal_window_days;
   end if;
  else
   select * into v from public.subscription_plan_versions where id = p.current_version_id;
   if not p_admin and not (private.sub_plan_open(p) and (p.visibility = 'public' or exists (select 1 from public.subscription_negotiated_prices n where n.school_id = p_school_id and n.plan_id = p.id and n.status = 'active' and (n.valid_until is null or n.valid_until > now())))) then
    raise exception 'This plan is not available';
   end if;
   if p.category = 'trial' then raise exception 'The trial plan cannot be purchased'; end if;
   v_kind := 'purchase'; v_start := now();
   if v_cur = 'trial' and cfg.trial_conversion = 'after_trial' then v_start := s.trial_ends_at; end if;
  end if;
  pr := private.sub_plan_price(p_school_id, v.id, p_interval);
  if pr is null then raise exception 'This billing period is not available for the % plan', v.name; end if;
  v_months := (pr->>'months')::int;
  if v_live and v_kind = 'purchase' then
   v_new_month := (pr->>'net_paise')::numeric / v_months;
   v_old_month := case when s.interval_months > 0 then s.price_paise::numeric / s.interval_months else 0 end;
   if v_new_month < v_old_month and v_cur in ('active','cancellation_scheduled') then
    if s.pending_plan_id = p.id and s.current_period_end <= now() + make_interval(days => cfg.renewal_window_days) then
     v_kind := 'renewal'; v_start := s.current_period_end;
     if s.next_attempt_id is not null then raise exception 'The next period is already paid.'; end if;
    else raise exception 'This is a smaller plan. Schedule the change and it will start at your next renewal.'; end if;
   else
    v_kind := 'upgrade'; v_start := now();
    if cfg.proration_enabled and s.period_paid_paise > 0 and s.current_period_end > now() then
     v_total_s := extract(epoch from s.current_period_end - s.current_period_start); v_left_s := extract(epoch from s.current_period_end - now());
     v_credit := floor(s.period_paid_paise * least(v_left_s / nullif(v_total_s,0), 1))::bigint;
    end if;
   end if;
  end if;
  v_end := v_start + make_interval(months => v_months);
  v_sub := (pr->>'list_paise')::bigint; v_disc := v_sub - (pr->>'net_paise')::bigint;
  v_lines := v_lines || jsonb_build_object('type','plan','code',p.code,'name',v.name||' plan','quantity',1,'months',v_months,'amount_paise',v_sub);
  if p_addons is null then
   select coalesce(jsonb_agg(jsonb_build_object('code', ad2.code, 'quantity', x.quantity)), '[]') into p_addons from public.school_subscription_addons x join public.subscription_addons ad2 on ad2.id = x.addon_id
    where x.school_id = p_school_id and x.status = 'active' and x.billing_basis = 'paid' and v_live;
  end if;
 end if;

 if jsonb_typeof(p_addons) <> 'array' or jsonb_array_length(p_addons) > 30 then raise exception 'Invalid add-on list'; end if;
 for a in select upper(x->>'code') as code, coalesce((x->>'quantity')::int, 1) as qty from jsonb_array_elements(p_addons) x loop
  select * into ad from public.subscription_addons where code = a.code;
  select * into av from public.subscription_addon_versions where id = ad.current_version_id;
  if exists (select 1 from jsonb_array_elements(v_addons) z where z->>'code' = a.code) then raise exception 'Each add-on can be listed once'; end if;
  -- an add-on the school already pays for keeps its agreed version on renewal
  if v_kind = 'renewal' then select coalesce((select x.addon_version_id from public.school_subscription_addons x where x.school_id = p_school_id and x.addon_id = ad.id and x.status = 'active'), av.id) into av.id;
   select * into av from public.subscription_addon_versions where id = av.id; end if;
  if ad.id is null or (not p_admin and (ad.status <> 'published' or not ad.is_active) and v_kind <> 'renewal') then raise exception 'An add-on in your list is not available'; end if;
  if av.monthly_price_paise is null then raise exception '% is priced individually. Contact RADX.', av.name; end if;
  if cardinality(av.eligible_plan_codes) > 0 and not p.code = any(av.eligible_plan_codes) then raise exception '% is not available with the % plan', av.name, v.name; end if;
  if not p_interval = any(av.allowed_intervals) then raise exception '% is not available for this billing period', av.name; end if;
  if a.qty < 1 or a.qty > av.max_quantity then raise exception 'Quantity for % must be 1 to %', av.name, av.max_quantity; end if;
  v_price := av.monthly_price_paise * a.qty * v_months; v_amt := v_price;
  if v_kind = 'addon' then
   if exists (select 1 from public.school_subscription_addons x where x.school_id = p_school_id and x.addon_id = ad.id and x.status = 'active') then raise exception '% is already active. Change the quantity when you renew.', av.name; end if;
   v_total_s := extract(epoch from s.current_period_end - s.current_period_start);
   v_amt := ceil(av.monthly_price_paise * a.qty * v_months * least(extract(epoch from s.current_period_end - now()) / nullif(extract(epoch from (now() + make_interval(months => v_months)) - now()),0), 60))::bigint;
  end if;
  v_sub := v_sub + v_amt;
  v_addons := v_addons || jsonb_build_object('code', ad.code, 'addon_id', ad.id, 'version_id', av.id, 'quantity', a.qty, 'monthly_price_paise', av.monthly_price_paise);
  v_lines := v_lines || jsonb_build_object('type','addon','code',ad.code,'name',av.name,'quantity',a.qty,'months',v_months,'amount_paise',v_amt, 'prorated', v_kind = 'addon');
 end loop;

 if v_credit > 0 and v_credit >= v_sub - v_disc then raise exception 'The unused value of your current plan is more than this purchase. Choose a longer billing period, or schedule the change for your next renewal.'; end if;
 tx := private.sub_tax(p_school_id, v_sub - v_disc - v_credit, v.gst_rate_bp);
 v_tax := (tx->>'tax_paise')::bigint;

 -- tell the school before it pays when it already uses more than the chosen plan allows
 if v_kind <> 'addon' then
  for l in select pl.limit_key, c.name, c.unit, pl.limit_value + coalesce((select sum((avv.grant_limits->>pl.limit_key)::bigint * (z->>'quantity')::int) from jsonb_array_elements(v_addons) z join public.subscription_addon_versions avv on avv.id = (z->>'version_id')::uuid),0) as val
     from public.subscription_plan_limits pl join public.subscription_limit_catalog c on c.limit_key = pl.limit_key
     where pl.version_id = v.id and not pl.is_unlimited and pl.limit_key in ('students','staff_records','staff_accounts','storage_bytes') loop
   u := private.sub_used(p_school_id, l.limit_key);
   if u > l.val then v_warn := v_warn || jsonb_build_object('limit_key', l.limit_key, 'name', l.name, 'unit', l.unit, 'used', u, 'limit', l.val); end if;
  end loop;
 end if;
 return jsonb_build_object('school_id', p_school_id, 'kind', v_kind, 'plan_code', p.code, 'plan_id', p.id, 'version_id', v.id, 'version_no', v.version_no, 'plan_name', v.name, 'interval', p_interval, 'months', v_months,
  'currency', v.currency, 'lines', v_lines, 'addons', v_addons, 'subtotal_paise', v_sub, 'discount_paise', v_disc, 'discount_label', pr->>'discount_label', 'credit_paise', v_credit,
  'taxable_paise', v_sub - v_disc - v_credit, 'tax', tx, 'total_paise', v_sub - v_disc - v_credit + v_tax, 'recurring_price_paise', (pr->>'net_paise')::bigint,
  'period_start', v_start, 'period_end', v_end, 'warnings', v_warn, 'from_status', v_cur);
end; $$;

------------------------------------------------------------------------------
-- 7. Activation, invoices, refunds (one transaction each)
------------------------------------------------------------------------------
create or replace function private.sub_next_invoice_no(p_type text, out no text, out fy text)
language plpgsql security definer set search_path = '' as $$
declare d date := (now() at time zone 'Asia/Kolkata')::date; y int; n int; cfg public.subscription_settings;
begin
 select * into cfg from public.subscription_settings where id;
 y := extract(year from d)::int - case when extract(month from d) < 4 then 1 else 0 end;
 fy := right(y::text,2)||'-'||right((y+1)::text,2);
 insert into public.subscription_invoice_counters(doc_type, financial_year, last_no) values (p_type, fy, 1)
 on conflict (doc_type, financial_year) do update set last_no = public.subscription_invoice_counters.last_no + 1 returning last_no into n;
 no := case p_type when 'invoice' then cfg.invoice_prefix else cfg.credit_note_prefix end||'/'||fy||'/'||lpad(n::text,5,'0');
end; $$;

create or replace function private.sub_issue_invoice(a public.subscription_payment_attempts, p_payment uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare cfg public.subscription_settings; b public.subscription_billing_profiles; t public.school_tenants; q jsonb := a.quote; n record; v_id uuid;
begin
 select id into v_id from public.subscription_invoices where attempt_id = a.id and doc_type = 'invoice';
 if v_id is not null then return v_id; end if;
 select * into cfg from public.subscription_settings where id;
 select * into b from public.subscription_billing_profiles where school_id = a.school_id;
 select * into t from public.school_tenants where school_id = a.school_id;
 select * into n from private.sub_next_invoice_no('invoice');
 insert into public.subscription_invoices(doc_type, invoice_no, financial_year, school_id, attempt_id, payment_id, seller, buyer, lines, currency, subtotal_paise, discount_paise, taxable_paise,
   cgst_paise, sgst_paise, igst_paise, tax_note, total_paise, period_start, period_end)
 values ('invoice', n.no, n.fy, a.school_id, a.id, p_payment,
  jsonb_build_object('name', cfg.seller_legal_name, 'gstin', case when cfg.gst_enabled then cfg.seller_gstin end, 'address', cfg.seller_address, 'state', cfg.seller_state, 'sac', cfg.sac_code, 'footer', cfg.invoice_footer),
  jsonb_build_object('name', coalesce(b.legal_name, t.school_name), 'gstin', b.gstin, 'address', coalesce(b.address, concat_ws(', ', t.address_line_1, t.address_line_2, t.city_town, t.pincode)), 'state', coalesce(b.state, t.state), 'school_id', t.school_id),
  q->'lines', a.currency, (q->>'subtotal_paise')::bigint, (q->>'discount_paise')::bigint + (q->>'credit_paise')::bigint, (q->>'taxable_paise')::bigint,
  (q->'tax'->>'cgst_paise')::bigint, (q->'tax'->>'sgst_paise')::bigint, (q->'tax'->>'igst_paise')::bigint,
  case when (q->'tax'->>'rate_bp')::int > 0 then (q->'tax'->>'note')||' at '||trim(trailing '.' from trim(trailing '0' from ((q->'tax'->>'rate_bp')::int/100.0)::numeric(6,2)::text))||'%' else q->'tax'->>'note' end,
  (q->>'total_paise')::bigint, (q->>'period_start')::timestamptz, (q->>'period_end')::timestamptz) returning id into v_id;
 return v_id;
end; $$;

create or replace function private.sub_apply_addons(p_school text, p_addons jsonb, p_start timestamptz, p_end timestamptz, p_attempt uuid, p_replace boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
 if p_replace then update public.school_subscription_addons set status = 'expired', ends_at = least(coalesce(ends_at, now()), now()), updated_at = now() where school_id = p_school and status = 'active' and billing_basis = 'paid'; end if;
 insert into public.school_subscription_addons(school_id, addon_id, addon_version_id, quantity, monthly_price_paise, starts_at, ends_at, attempt_id)
 select p_school, (x->>'addon_id')::uuid, (x->>'version_id')::uuid, (x->>'quantity')::int, (x->>'monthly_price_paise')::bigint, p_start, p_end, p_attempt from jsonb_array_elements(p_addons) x
 on conflict (school_id, addon_id) where status = 'active' do update set addon_version_id = excluded.addon_version_id, quantity = excluded.quantity, monthly_price_paise = excluded.monthly_price_paise,
  billing_basis = 'paid', ends_at = excluded.ends_at, attempt_id = excluded.attempt_id, updated_at = now();
end; $$;

-- Puts a paid calculation into effect. Called only after the payment was verified.
create or replace function private.sub_apply_attempt(a public.subscription_payment_attempts, p_actor text default 'payment')
returns void language plpgsql security definer set search_path = '' as $$
declare s public.school_subscriptions; q jsonb := a.quote; v_type text; v_paid bigint := (a.quote->>'taxable_paise')::bigint; v_end timestamptz := (a.quote->>'period_end')::timestamptz; v_start timestamptz := (a.quote->>'period_start')::timestamptz;
begin
 select * into s from public.school_subscriptions where school_id = a.school_id for update;
 if a.kind = 'addon' then
  perform private.sub_apply_addons(a.school_id, q->'addons', now(), s.current_period_end, a.id, false);
  -- recorded as if paid for the whole period, so a later upgrade credits exactly the unused part
  update public.school_subscriptions set period_paid_paise = period_paid_paise + floor(v_paid * greatest(extract(epoch from s.current_period_end - s.current_period_start) / nullif(extract(epoch from s.current_period_end - now()),0), 1))::bigint
   where id = s.id and s.current_period_end > now();
  perform private.sub_event(a.school_id, 'addon.activated', p_actor, a.created_by, jsonb_build_object('addons', q->'addons', 'amount_paise', a.amount_paise), 'addon:'||a.id);
  perform private.sub_notify(a.school_id, 'addon_activated', 'success', 'Add-on activated', (select string_agg(x->>'name', ', ') from jsonb_array_elements(q->'lines') x), 'addon:'||a.id);
  return;
 end if;
 -- A renewal on different terms that was paid early waits until the current period is over.
 if a.kind = 'renewal' and s.current_period_end > now() and ((q->>'version_id')::uuid <> s.plan_version_id or q->>'interval' is distinct from s.billing_interval) then
  update public.school_subscriptions set next_attempt_id = a.id, cancel_requested_at = null, cancel_reason = null, status = 'active' where id = s.id;
  perform private.sub_event(a.school_id, 'renewal.paid_early', p_actor, a.created_by, jsonb_build_object('starts_at', s.current_period_end, 'plan', q->>'plan_code'), 'early:'||a.id);
  return;
 end if;
 if a.kind = 'purchase' then v_type := case s.status when 'trial' then 'trial_converted' when 'expired' then 'reactivation' when 'cancelled' then 'reactivation' else 'purchase' end;
   if private.sub_status(s) = 'expired' and s.billing_basis = 'none' and s.trial_started_at is not null then v_type := 'trial_converted'; end if;
 elsif a.kind = 'upgrade' then v_type := 'upgrade';
 else v_type := case when (q->>'plan_id')::uuid = s.plan_id then 'renewal' else 'downgrade' end; end if;
 -- never shorten what was bought: if payment arrives late, the period starts when it was paid
 if a.kind <> 'renewal' and v_start < now() then v_end := v_end + (now() - v_start); v_start := now(); end if;
 update public.school_subscriptions set plan_id = (q->>'plan_id')::uuid, plan_version_id = (q->>'version_id')::uuid, status = 'active', billing_interval = q->>'interval', interval_months = (q->>'months')::int,
  currency = a.currency, price_paise = (q->>'recurring_price_paise')::bigint, billing_basis = 'paid',
  period_paid_paise = case when a.kind = 'renewal' and s.current_period_end > now() then s.period_paid_paise + v_paid when a.kind = 'upgrade' then v_paid + (q->>'credit_paise')::bigint else v_paid end,
  current_period_start = case when a.kind = 'renewal' and s.current_period_end > now() then s.current_period_start when v_start > now() then now() else v_start end,
  current_period_end = v_end, grace_ends_at = null, cancel_requested_at = null, cancel_reason = null, cancelled_at = null,
  pending_plan_id = null, pending_version_id = null, pending_interval = null, pending_not_before = null, pending_source = null, next_attempt_id = null where id = s.id;
 perform private.sub_apply_addons(a.school_id, q->'addons', now(), v_end, a.id, true);
 insert into public.plan_change_history(school_id, change_type, from_version_id, to_version_id, from_price_paise, to_price_paise, from_months, to_months, actor_type, actor_id)
 values (a.school_id, v_type, s.plan_version_id, (q->>'version_id')::uuid, s.price_paise, (q->>'recurring_price_paise')::bigint, s.interval_months, (q->>'months')::int, p_actor, a.created_by);
 perform private.sub_event(a.school_id, case when a.kind = 'renewal' then 'renewal.completed' else 'subscription.'||v_type end, p_actor, a.created_by,
   jsonb_build_object('plan', q->>'plan_code', 'version', q->>'version_no', 'interval', q->>'interval', 'until', v_end, 'amount_paise', a.amount_paise), 'applied:'||a.id);
 perform private.sub_notify(a.school_id, case when a.kind = 'renewal' then 'renewal_completed' else 'package_purchased' end, 'success', case when a.kind = 'renewal' then 'Subscription renewed' else (q->>'plan_name')||' plan is active' end,
   'Valid until '||to_char(v_end at time zone 'Asia/Kolkata','DD Mon YYYY')||'.', 'applied:'||a.id);
end; $$;

-- Verified payment -> payment record, activation, invoice. Safe to call any number of times for the same payment.
create or replace function private.sub_settle(p_order_id text, p_payment_id text, p_amount_paise bigint, p_currency text, p_method text, p_webhook_event bigint default null, p_recorded_by uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.subscription_payment_attempts; v_pay public.platform_payments; v_problem text; v_inv uuid;
begin
 select * into a from public.subscription_payment_attempts where provider_order_id = p_order_id for update;
 if a.id is null then return jsonb_build_object('result', 'unknown_order'); end if;
 perform 1 from public.school_subscriptions where school_id = a.school_id for update;
 select * into v_pay from public.platform_payments where provider = a.provider and provider_payment_id = p_payment_id for update;
 if v_pay.id is not null and v_pay.status in ('captured','refunded','partially_refunded') and v_pay.attempt_id is not null then return jsonb_build_object('result', 'already_processed', 'attempt_id', a.id, 'needs_review', v_pay.needs_review); end if;
 if a.status = 'paid' then v_problem := 'duplicate_payment';
 elsif p_amount_paise is distinct from a.amount_paise or upper(coalesce(p_currency,'')) <> a.currency then v_problem := 'amount_mismatch';
 elsif exists (select 1 from public.subscription_payment_attempts x where x.school_id = a.school_id and x.id <> a.id and x.status = 'paid' and x.paid_at > a.created_at and (x.kind <> 'addon' or a.kind = 'addon')) then v_problem := 'outdated_order'; end if;

 insert into public.platform_payments(provider, provider_payment_id, provider_order_id, school_id, amount, amount_paise, currency, status, kind, plan_code, attempt_id, method, webhook_event_id, needs_review, review_note, recorded_by, verified_at)
 values (a.provider, p_payment_id, p_order_id, a.school_id, p_amount_paise / 100.0, p_amount_paise, upper(p_currency), 'captured', case when a.kind = 'addon' then 'other' else 'subscription' end, a.quote->>'plan_code', a.id, left(p_method,40), p_webhook_event, v_problem is not null, v_problem, p_recorded_by, now())
 on conflict (provider, provider_payment_id) do update set status = 'captured', amount = excluded.amount, amount_paise = excluded.amount_paise, attempt_id = excluded.attempt_id, method = coalesce(excluded.method, public.platform_payments.method),
  failure_reason = null, needs_review = excluded.needs_review, review_note = excluded.review_note, webhook_event_id = coalesce(excluded.webhook_event_id, public.platform_payments.webhook_event_id), updated_at = now() returning * into v_pay;

 if v_problem is not null then
  if a.status <> 'paid' then update public.subscription_payment_attempts set status = 'review', failure_reason = v_problem, updated_at = now() where id = a.id; end if;
  perform private.sub_event(a.school_id, 'payment.needs_review', 'payment', null, jsonb_build_object('reason', v_problem, 'payment_id', p_payment_id, 'paid_paise', p_amount_paise, 'expected_paise', a.amount_paise), 'review:'||p_payment_id);
  insert into public.platform_security_events(kind, severity, title, detail, school_id, dedupe_key) values ('payment_needs_review', 'high', 'A payment needs review: '||replace(v_problem,'_',' '),
   jsonb_build_object('payment_id', p_payment_id, 'paid_paise', p_amount_paise, 'expected_paise', a.amount_paise), a.school_id, 'payment_review:'||p_payment_id) on conflict (dedupe_key) do nothing;
  return jsonb_build_object('result', v_problem, 'attempt_id', a.id);
 end if;

 update public.subscription_payment_attempts set status = 'paid', paid_at = now(), failure_reason = null, updated_at = now() where id = a.id returning * into a;
 update public.subscription_payment_attempts set status = 'superseded', updated_at = now() where school_id = a.school_id and id <> a.id and status in ('created','failed') and (kind <> 'addon' or a.kind = 'addon');
 perform private.sub_apply_attempt(a, case when a.provider = 'offline' then 'radx' else 'payment' end);
 v_inv := private.sub_issue_invoice(a, v_pay.id);
 update public.platform_payments set invoice_no = (select invoice_no from public.subscription_invoices where id = v_inv) where id = v_pay.id;
 perform private.sub_notify(a.school_id, 'payment_successful', 'success', 'Payment received', 'We received '||to_char(p_amount_paise/100.0,'FM99,99,99,990.00')||' '||a.currency||'. Your invoice is ready.', 'paid:'||p_payment_id);
 perform private.platform_emit('payment.succeeded', 'payment:'||p_payment_id||':captured', a.school_id, a.provider, jsonb_build_object('amount', a.currency||' '||to_char(p_amount_paise/100.0,'FM9999999990.00')));
 return jsonb_build_object('result', 'activated', 'attempt_id', a.id, 'invoice_id', v_inv);
end; $$;

create or replace function private.sub_payment_failed(p_order_id text, p_payment_id text, p_amount_paise bigint, p_currency text, p_reason text, p_webhook_event bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.subscription_payment_attempts; v_new boolean;
begin
 select * into a from public.subscription_payment_attempts where provider_order_id = p_order_id for update;
 if a.id is null then return jsonb_build_object('result','unknown_order'); end if;
 insert into public.platform_payments(provider, provider_payment_id, provider_order_id, school_id, amount, amount_paise, currency, status, kind, plan_code, attempt_id, failure_reason, webhook_event_id)
 values (a.provider, p_payment_id, p_order_id, a.school_id, p_amount_paise/100.0, p_amount_paise, upper(coalesce(p_currency,'INR')), 'failed', case when a.kind = 'addon' then 'other' else 'subscription' end, a.quote->>'plan_code', a.id, left(p_reason,300), p_webhook_event)
 on conflict (provider, provider_payment_id) do nothing returning true into v_new;
 if v_new is null then return jsonb_build_object('result','already_processed'); end if;
 update public.subscription_payment_attempts set status = case when status = 'created' then 'failed' else status end, failure_reason = left(p_reason,300), failure_count = failure_count + 1, updated_at = now() where id = a.id and status <> 'paid';
 if a.kind = 'renewal' and a.status <> 'paid' then update public.school_subscriptions set status = 'past_due' where school_id = a.school_id and status in ('active','grace_period') and current_period_end <= now(); end if;
 perform private.sub_event(a.school_id, case when a.kind = 'renewal' then 'renewal.failed' else 'payment.failed' end, 'payment', a.created_by, jsonb_build_object('reason', left(p_reason,300)), 'failed:'||p_payment_id);
 perform private.sub_notify(a.school_id, 'payment_failed', 'warning', 'Payment did not go through', 'Nothing was activated. You can try again from Subscription & Billing.', 'failed:'||p_payment_id);
 perform private.platform_emit('payment.failed', 'payment:'||p_payment_id||':failed', a.school_id, a.provider, jsonb_build_object('reason', left(p_reason,200)));
 return jsonb_build_object('result','recorded');
end; $$;

create or replace function private.sub_refund_update(p_payment_id text, p_refund_id text, p_amount_paise bigint, p_status text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.platform_payments; r public.subscription_refunds; i public.subscription_invoices; n record; v_total bigint; v_tax bigint; v_taxable bigint; v_c bigint; v_s bigint; v_note uuid; v_prev bigint;
begin
 select * into p from public.platform_payments where provider_payment_id = p_payment_id for update;
 if p.id is null then return jsonb_build_object('result','unknown_payment'); end if;
 select * into r from public.subscription_refunds where provider_refund_id = p_refund_id for update;
 if r.id is null then -- the refund RADX asked for, or one made directly in the provider's dashboard
  select * into r from public.subscription_refunds where payment_id = p.id and provider_refund_id is null and amount_paise = p_amount_paise and status in ('requested','pending') order by created_at limit 1 for update;
  if r.id is null then insert into public.subscription_refunds(payment_id, school_id, provider_refund_id, amount_paise, status, reason) values (p.id, p.school_id, p_refund_id, p_amount_paise, 'pending', 'Started in the payment provider') returning * into r;
  else update public.subscription_refunds set provider_refund_id = p_refund_id, updated_at = now() where id = r.id returning * into r; end if;
 end if;
 if r.status in ('processed','failed') then return jsonb_build_object('result','already_processed'); end if;
 if p_status <> 'processed' then
  update public.subscription_refunds set status = case p_status when 'failed' then 'failed' else 'pending' end, updated_at = now() where id = r.id;
  return jsonb_build_object('result', p_status);
 end if;
 select coalesce(sum(amount_paise),0) into v_prev from public.subscription_refunds where payment_id = p.id and status = 'processed';
 v_total := least(r.amount_paise, coalesce(p.amount_paise, round(p.amount*100)::bigint) - v_prev);
 if v_total <= 0 then update public.subscription_refunds set status = 'failed', updated_at = now() where id = r.id; return jsonb_build_object('result','exceeds_payment'); end if;
 select * into i from public.subscription_invoices where payment_id = p.id and doc_type = 'invoice';
 if i.id is not null then
  v_tax := case when i.total_paise = 0 then 0 else round((i.cgst_paise + i.sgst_paise + i.igst_paise)::numeric * v_total / i.total_paise)::bigint end;
  v_taxable := v_total - v_tax; v_c := case when i.cgst_paise > 0 then v_tax / 2 else 0 end; v_s := case when i.cgst_paise > 0 then v_tax - v_tax / 2 else 0 end;
  select * into n from private.sub_next_invoice_no('credit_note');
  insert into public.subscription_invoices(doc_type, invoice_no, financial_year, school_id, attempt_id, payment_id, original_invoice_id, seller, buyer, lines, currency, subtotal_paise, taxable_paise, cgst_paise, sgst_paise, igst_paise, tax_note, total_paise, reason)
  values ('credit_note', n.no, n.fy, i.school_id, i.attempt_id, p.id, i.id, i.seller, i.buyer, jsonb_build_array(jsonb_build_object('type','refund','name','Refund against '||i.invoice_no,'quantity',1,'amount_paise',v_taxable)), i.currency,
   v_taxable, v_taxable, v_c, v_s, case when i.igst_paise > 0 then v_tax else 0 end, i.tax_note, v_total, r.reason) returning id into v_note;
 end if;
 update public.subscription_refunds set status = 'processed', amount_paise = v_total, credit_note_id = v_note, updated_at = now() where id = r.id;
 update public.platform_payments set refunded_paise = v_prev + v_total, refunded_amount = (v_prev + v_total)/100.0, status = case when v_prev + v_total >= coalesce(amount_paise, round(amount*100)::bigint) then 'refunded' else 'partially_refunded' end, updated_at = now() where id = p.id;
 perform private.sub_event(p.school_id, 'payment.refunded', 'payment', r.requested_by, jsonb_build_object('payment_id', p_payment_id, 'amount_paise', v_total), 'refund:'||p_refund_id);
 return jsonb_build_object('result','processed','credit_note_id', v_note);
end; $$;

-- Edge Function entry points (service role only; the functions verify the caller or the signature first)
create or replace function public.sub_internal_create_attempt(p_school_id text, p_user_id uuid, p_plan_code text, p_interval text, p_addons jsonb, p_kind text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare q jsonb; a public.subscription_payment_attempts; cfg public.subscription_settings;
begin
 if not exists (select 1 from public.school_tenants where school_id = p_school_id and admin_user_id = p_user_id and account_status <> 'suspended') then raise exception 'Only the school Admin can buy a plan'; end if;
 if (select count(*) from public.subscription_payment_attempts where school_id = p_school_id and created_at > now() - interval '1 hour') >= 20 then raise exception 'Too many checkout attempts. Try again in an hour.'; end if;
 select * into cfg from public.subscription_settings where id;
 if not exists (select 1 from public.subscription_billing_profiles where school_id = p_school_id) then raise exception 'Add your billing details first'; end if;
 perform 1 from public.school_subscriptions where school_id = p_school_id for update;
 q := private.sub_quote(p_school_id, p_plan_code, p_interval, p_addons, case when p_kind = 'addon' then 'addon' end);
 if (q->>'total_paise')::bigint < 100 then raise exception 'This plan has no online payment. Contact RADX to activate it.'; end if;
 insert into public.subscription_payment_attempts(school_id, kind, quote, amount_paise, currency, created_by) values (p_school_id, q->>'kind', q, (q->>'total_paise')::bigint, q->>'currency', p_user_id) returning * into a;
 perform private.sub_event(p_school_id, 'checkout.started', 'school', p_user_id, jsonb_build_object('attempt_id', a.id, 'plan', q->>'plan_code', 'amount_paise', a.amount_paise));
 return jsonb_build_object('attempt_id', a.id, 'amount_paise', a.amount_paise, 'currency', a.currency, 'quote', q);
end; $$;
create or replace function public.sub_internal_attach_order(p_attempt_id uuid, p_order_id text, p_error text default null)
returns void language sql security definer set search_path = '' as $$
 update public.subscription_payment_attempts set provider_order_id = p_order_id, status = case when p_order_id is null then 'failed' else status end, failure_reason = left(p_error,300), updated_at = now()
 where id = p_attempt_id and provider_order_id is null and status = 'created';
$$;
create or replace function public.sub_internal_attempt_for(p_order_id text, p_user_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('attempt_id', a.id, 'school_id', a.school_id, 'amount_paise', a.amount_paise, 'currency', a.currency, 'status', a.status)
 from public.subscription_payment_attempts a join public.school_tenants t on t.school_id = a.school_id where a.provider_order_id = p_order_id and t.admin_user_id = p_user_id;
$$;
create or replace function public.sub_internal_settle(p_order_id text, p_payment_id text, p_amount_paise bigint, p_currency text, p_method text, p_webhook_event bigint default null)
returns jsonb language sql security definer set search_path = '' as $$ select private.sub_settle(p_order_id, p_payment_id, p_amount_paise, p_currency, p_method, p_webhook_event) $$;
create or replace function public.sub_internal_payment_failed(p_order_id text, p_payment_id text, p_amount_paise bigint, p_currency text, p_reason text, p_webhook_event bigint default null)
returns jsonb language sql security definer set search_path = '' as $$ select private.sub_payment_failed(p_order_id, p_payment_id, p_amount_paise, p_currency, p_reason, p_webhook_event) $$;
create or replace function public.sub_internal_refund_update(p_payment_id text, p_refund_id text, p_amount_paise bigint, p_status text)
returns jsonb language sql security definer set search_path = '' as $$ select private.sub_refund_update(p_payment_id, p_refund_id, p_amount_paise, p_status) $$;

------------------------------------------------------------------------------
-- 8. Lifecycle job: status changes, reminders, usage alerts, daily usage snapshot
------------------------------------------------------------------------------
create or replace function private.sub_run_lifecycle(p_at timestamptz default now())
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.school_subscriptions; cfg public.subscription_settings; a public.subscription_payment_attempts; v_new text; d int; v_left numeric; v_n int := 0; v_err int := 0; k text; u jsonb; v_date text; v_day date := (p_at at time zone 'Asia/Kolkata')::date; v_mon text := to_char(p_at at time zone 'Asia/Kolkata','YYYYMM');
begin
 if not pg_try_advisory_xact_lock(hashtext('radx_sub_lifecycle')) then return jsonb_build_object('skipped', true); end if;
 select * into cfg from public.subscription_settings where id;
 for s in select * from public.school_subscriptions loop
  begin
   -- a renewal on new terms that was already paid starts now
   if s.next_attempt_id is not null and s.current_period_end <= p_at then
    select * into a from public.subscription_payment_attempts where id = s.next_attempt_id;
    update public.school_subscriptions set next_attempt_id = null where id = s.id;
    perform private.sub_apply_attempt(a, 'system'); v_n := v_n + 1; continue;
   end if;
   v_new := private.sub_status(s, p_at);
   if v_new <> s.status and v_new <> 'suspended' then
    v_n := v_n + 1; v_date := to_char(coalesce(s.current_period_end, s.trial_ends_at) at time zone 'Asia/Kolkata','DD Mon YYYY');
    update public.school_subscriptions set status = v_new, cancelled_at = case when v_new = 'cancelled' then p_at else cancelled_at end,
      grace_ends_at = case when v_new in ('grace_period','past_due') then coalesce(grace_ends_at, current_period_end + make_interval(days => cfg.grace_days)) else grace_ends_at end where id = s.id;
    perform private.sub_event(s.school_id, case when s.status = 'trial' then 'trial.expired' else 'subscription.'||v_new end, 'system', null, jsonb_build_object('from', s.status, 'to', v_new), 'life:'||s.id||':'||v_new||':'||coalesce(extract(epoch from coalesce(s.current_period_end, s.trial_ends_at))::bigint::text,''));
    if s.status = 'trial' then perform private.sub_notify(s.school_id, 'trial_expired', 'critical', 'Your free trial has ended', 'Your data is safe. Choose a plan to continue adding and changing records.', 'trial_expired:'||s.id||':'||extract(epoch from s.trial_ends_at)::bigint);
    elsif v_new in ('grace_period','past_due') then perform private.sub_notify(s.school_id, 'renewal_approaching', 'critical', 'Your plan needs renewal', 'It ended on '||v_date||'. Everything keeps working for '||cfg.grace_days||' more days.', 'grace:'||s.id||':'||extract(epoch from s.current_period_end)::bigint);
    else perform private.sub_notify(s.school_id, 'subscription_expired', 'critical', case v_new when 'cancelled' then 'Your subscription was cancelled' else 'Your subscription has ended' end, 'Your data is safe. Choose a plan to continue adding and changing records.', 'expired:'||s.id||':'||coalesce(extract(epoch from s.current_period_end)::bigint::text,'')); end if;
   end if;
   if v_new = 'trial' and s.trial_ends_at is not null then
    v_left := extract(epoch from s.trial_ends_at - p_at)/86400;
    select min(x) into d from unnest(cfg.trial_reminder_days) x where v_left <= x;
    if d is not null then perform private.sub_notify(s.school_id, 'trial_expiring', 'warning', 'Your free trial ends on '||to_char(s.trial_ends_at at time zone 'Asia/Kolkata','DD Mon YYYY'), 'Choose a plan to keep working without a break. You are never charged automatically.', 'trial_expiring:'||s.id||':'||extract(epoch from s.trial_ends_at)::bigint||':'||d); end if;
   elsif v_new = 'active' and s.current_period_end is not null and s.next_attempt_id is null then
    v_left := extract(epoch from s.current_period_end - p_at)/86400;
    select min(x) into d from unnest(cfg.renewal_reminder_days) x where v_left <= x;
    if d is not null then perform private.sub_notify(s.school_id, 'renewal_approaching', 'warning', 'Renewal is due on '||to_char(s.current_period_end at time zone 'Asia/Kolkata','DD Mon YYYY'), 'Renew from Subscription & Billing. You are never charged automatically.', 'renewal:'||s.id||':'||extract(epoch from s.current_period_end)::bigint||':'||d); end if;
   end if;
   update public.school_subscription_addons set status = 'expired', updated_at = now() where school_id = s.school_id and status = 'active' and ends_at <= p_at;
   -- usage: one snapshot per day, one alert per step
   if not exists (select 1 from public.school_usage where school_id = s.school_id and usage_date = v_day and recorded_at > p_at - interval '1 hour') then
    u := private.sub_usage(s.school_id);
    insert into public.school_usage(school_id, usage_date, usage) values (s.school_id, v_day, u) on conflict (school_id, usage_date) do update set usage = excluded.usage, recorded_at = now();
    foreach k in array array['students','storage_bytes','ai_requests_month','staff_records','staff_accounts'] loop
     continue when (u->k->>'percent') is null or (u->k->>'percent')::numeric < cfg.usage_warn_percent;
     perform private.sub_notify(s.school_id, case k when 'students' then 'student_limit' when 'storage_bytes' then 'storage_limit' when 'ai_requests_month' then 'ai_allowance' else 'staff_limit' end||case when (u->k->>'percent')::numeric >= 100 then '_reached' else '_approaching' end,
      case when (u->k->>'percent')::numeric >= 100 then 'critical' else 'warning' end,
      (u->k->>'name')||case when (u->k->>'percent')::numeric >= 100 then ': limit reached' else ': '||(u->k->>'percent')||'% used' end, 'Existing records are not affected. See your usage in Subscription & Billing.',
      'usage:'||s.school_id||':'||k||':'||(u->k->>'limit')||':'||case when (u->k->>'percent')::numeric >= 100 then 'full' else 'near' end||case when k like 'ai%' then ':'||v_mon else '' end);
    end loop;
   end if;
  exception when others then v_err := v_err + 1; raise warning 'subscription lifecycle failed for %: %', s.school_id, sqlerrm; end;
 end loop;
 update public.subscription_payment_attempts set status = 'expired', updated_at = now() where status in ('created','failed') and created_at < p_at - interval '2 days';
 update public.custom_school_entitlements set status = 'revoked', revoked_at = now() where status = 'active' and valid_until <= p_at;
 update public.subscription_negotiated_prices set status = 'revoked', revoked_at = now() where status = 'active' and valid_until <= p_at;
 return jsonb_build_object('changed', v_n, 'errors', v_err);
end; $$;
do $$ begin
 if exists (select 1 from pg_namespace where nspname = 'cron') and not exists (select 1 from cron.job where jobname = 'radx-subscription-lifecycle') then
  perform cron.schedule('radx-subscription-lifecycle', '*/5 * * * *', 'select private.sub_run_lifecycle()');
 end if;
end $$;

------------------------------------------------------------------------------
-- 9. Functions the Acadamix app calls. The school is always checked against the signed-in user.
------------------------------------------------------------------------------
create or replace function private.sub_is_member(p_school_id text)
returns boolean language sql stable security definer set search_path = '' as $$
 select exists (select 1 from public.school_tenants t where t.school_id = p_school_id and t.admin_user_id = (select auth.uid()))
     or exists (select 1 from public.school_user_roles r where r.school_id = p_school_id and r.user_id = (select auth.uid()) and r.status = 'active')
     or coalesce(auth.jwt()->>'role','') = 'service_role';
$$;
create or replace function private.sub_need_member(p_school_id text) returns void language plpgsql stable security definer set search_path = '' as $$
begin if not private.sub_is_member(p_school_id) then raise exception 'You do not have access to this school' using errcode = '42501'; end if; end; $$;
create or replace function private.sub_need_admin(p_school_id text) returns void language plpgsql stable security definer set search_path = '' as $$
begin if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can open Subscription & Billing' using errcode = '42501'; end if; end; $$;

create or replace function private.sub_plan_card(p public.subscription_plans, p_school_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('code', p.code, 'name', v.name, 'description', v.description, 'icon', v.icon, 'labels', v.labels, 'highlights', v.highlights, 'category', p.category, 'recommended', p.is_recommended, 'version', v.version_no,
  'currency', v.currency, 'gst_rate_bp', v.gst_rate_bp, 'trial_days', v.trial_days,
  'prices', (select coalesce(jsonb_agg(x.pr order by (x.pr->>'months')::int), '[]') from (select private.sub_plan_price(p_school_id, v.id, i) pr from unnest(array['monthly','quarterly','half_yearly','yearly','custom']) i) x where x.pr is not null),
  'features', (select coalesce(jsonb_object_agg(f.feature_key, f.is_enabled), '{}') from public.subscription_plan_features f where f.version_id = v.id),
  'limits', (select coalesce(jsonb_object_agg(l.limit_key, case when l.is_unlimited then null else l.limit_value end), '{}') from public.subscription_plan_limits l where l.version_id = v.id))
 from public.subscription_plan_versions v where v.id = p.current_version_id;
$$;
-- Published plans. Without a school: public prices only (used on the registration page). With a school: that school's own prices.
create or replace function public.get_published_plans(p_school_id text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
 if p_school_id is not null then perform private.sub_need_admin(p_school_id); end if;
 return jsonb_build_object(
  'plans', (select coalesce(jsonb_agg(private.sub_plan_card(p, p_school_id) order by p.sort_order), '[]') from public.subscription_plans p
     where private.sub_plan_open(p) and (p.visibility = 'public' or (p_school_id is not null and exists (select 1 from public.subscription_negotiated_prices n where n.school_id = p_school_id and n.plan_id = p.id and n.status = 'active')))),
  'trial', (select jsonb_build_object('enabled', s.trial_enabled, 'plan', private.sub_plan_card(p, null)) from public.subscription_settings s join public.subscription_plans p on p.code = s.trial_plan_code where s.id),
  'modules', (select jsonb_agg(jsonb_build_object('key', m.module_key, 'name', m.name, 'features', (select coalesce(jsonb_agg(jsonb_build_object('key', f.feature_key, 'name', f.name, 'description', f.description, 'planned', f.enforcement = 'planned') order by f.sort_order), '[]')
     from public.subscription_feature_catalog f where f.module_key = m.module_key)) order by m.sort_order) from public.subscription_modules m),
  'limits', (select jsonb_agg(jsonb_build_object('key', limit_key, 'name', name, 'unit', unit, 'planned', enforcement = 'planned') order by sort_order) from public.subscription_limit_catalog),
  'addons', (select coalesce(jsonb_agg(jsonb_build_object('code', a.code, 'name', v.name, 'description', v.description, 'monthly_price_paise', v.monthly_price_paise, 'max_quantity', v.max_quantity, 'eligible_plan_codes', v.eligible_plan_codes, 'allowed_intervals', v.allowed_intervals, 'currency', v.currency) order by a.sort_order), '[]')
     from public.subscription_addons a join public.subscription_addon_versions v on v.id = a.current_version_id where a.status = 'published' and a.is_active),
  'gst_enabled', (select gst_enabled from public.subscription_settings where id));
end; $$;

create or replace function public.get_school_entitlements(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin perform private.sub_need_member(p_school_id);
 return private.sub_entitlements(p_school_id) - array['price_paise','addons','gst_rate_bp','currency','subscription_id']; end; $$;
create or replace function public.check_feature_access(p_school_id text, p_feature text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare e jsonb; b text;
begin perform private.sub_need_member(p_school_id); e := private.sub_entitlements(p_school_id); b := private.sub_feature_block(e, p_feature);
 return jsonb_build_object('allowed', b is null or e->>'enforcement' = 'monitor', 'reason', b, 'feature', p_feature, 'plan_name', e->>'plan_name', 'status', e->>'status'); end; $$;
create or replace function private.sub_public_limit(p_school_id text, p_limit text, p_adding bigint)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare e jsonb; c jsonb; begin perform private.sub_need_member(p_school_id); e := private.sub_entitlements(p_school_id); c := private.sub_limit_check(p_school_id, p_limit, p_adding, e);
 return c || jsonb_build_object('allowed', (c->>'allowed')::boolean or e->>'enforcement' = 'monitor', 'over_limit', not (c->>'allowed')::boolean); end; $$;
create or replace function public.check_student_limit(p_school_id text, p_adding integer default 1) returns jsonb language sql stable security definer set search_path = '' as $$ select private.sub_public_limit(p_school_id, 'students', p_adding) $$;
create or replace function public.check_staff_limit(p_school_id text, p_adding integer default 1) returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('records', private.sub_public_limit(p_school_id, 'staff_records', p_adding), 'accounts', private.sub_public_limit(p_school_id, 'staff_accounts', p_adding)) $$;
create or replace function public.check_storage_limit(p_school_id text, p_bytes bigint default 1) returns jsonb language sql stable security definer set search_path = '' as $$ select private.sub_public_limit(p_school_id, 'storage_bytes', p_bytes) $$;
create or replace function public.check_ai_usage_limit(p_school_id text) returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('feature', public.check_feature_access(p_school_id, 'ai.assistant'), 'requests', private.sub_public_limit(p_school_id, 'ai_requests_month', 1), 'tokens', private.sub_public_limit(p_school_id, 'ai_tokens_month', 1)) $$;
create or replace function public.check_campus_limit(p_school_id text, p_adding integer default 1) returns jsonb language sql stable security definer set search_path = '' as $$ select private.sub_public_limit(p_school_id, 'campuses', p_adding) $$;
create or replace function public.check_connector_access(p_school_id text, p_connector text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin if p_connector not in ('sms','whatsapp') then raise exception 'Unknown connector'; end if; return public.check_feature_access(p_school_id, 'connectors.'||p_connector); end; $$;
create or replace function public.get_subscription_usage(p_school_id text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin perform private.sub_need_admin(p_school_id);
 return jsonb_build_object('usage', private.sub_usage(p_school_id),
  'history', (select coalesce(jsonb_agg(jsonb_build_object('date', usage_date, 'usage', usage) order by usage_date), '[]') from (select * from public.school_usage where school_id = p_school_id order by usage_date desc limit 90) h),
  'ai_by_kind', (select coalesce(jsonb_agg(jsonb_build_object('kind', k, 'requests', n, 'tokens', tk) order by n desc), '[]') from (select request_kind k, count(*) n, sum(coalesce(input_tokens,0)+coalesce(output_tokens,0)) tk from public.ai_usage_logs where school_id = p_school_id and created_at >= private.sub_month_start() group by 1) z),
  'ai_resets_at', private.sub_month_start() + interval '1 month'); end; $$;
create or replace function public.calculate_subscription_price(p_school_id text, p_plan_code text, p_interval text, p_addons jsonb default null, p_kind text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin perform private.sub_need_admin(p_school_id); return private.sub_quote(p_school_id, p_plan_code, p_interval, p_addons, case when p_kind = 'addon' then 'addon' end); end; $$;

create or replace function private.sub_payment_rows(p_school_id text, p_limit integer)
returns jsonb language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'reference', p.provider_payment_id, 'provider', p.provider, 'amount_paise', coalesce(p.amount_paise, round(p.amount*100)::bigint), 'refunded_paise', p.refunded_paise, 'currency', p.currency, 'status', p.status,
  'method', p.method, 'failure_reason', p.failure_reason, 'needs_review', p.needs_review, 'created_at', p.created_at, 'invoice_no', p.invoice_no) order by p.created_at desc), '[]')
 from (select * from public.platform_payments where school_id = p_school_id order by created_at desc limit p_limit) p;
$$;
create or replace function public.get_school_subscription(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.school_subscriptions; cfg public.subscription_settings;
begin
 perform private.sub_need_admin(p_school_id);
 select * into s from public.school_subscriptions where school_id = p_school_id; select * into cfg from public.subscription_settings where id;
 return jsonb_build_object('entitlements', private.sub_entitlements(p_school_id), 'usage', private.sub_usage(p_school_id),
  'subscription', jsonb_build_object('status', private.sub_status(s), 'interval', s.billing_interval, 'months', s.interval_months, 'price_paise', s.price_paise, 'currency', s.currency, 'basis', s.billing_basis,
    'trial_started_at', s.trial_started_at, 'trial_ends_at', s.trial_ends_at, 'period_start', s.current_period_start, 'period_end', s.current_period_end, 'cancel_requested_at', s.cancel_requested_at,
    'next_paid', s.next_attempt_id is not null, 'renewal_opens_at', s.current_period_end - make_interval(days => cfg.renewal_window_days),
    'plan_highlights', (select highlights from public.subscription_plan_versions where id = s.plan_version_id),
    'renewal_price_paise', (private.sub_plan_price(p_school_id, s.plan_version_id, s.billing_interval)->>'net_paise')::bigint,
    'pending', case when s.pending_plan_id is not null then (select jsonb_build_object('plan_code', p.code, 'plan_name', v.name, 'interval', s.pending_interval, 'not_before', s.pending_not_before, 'source', s.pending_source) from public.subscription_plans p join public.subscription_plan_versions v on v.id = s.pending_version_id where p.id = s.pending_plan_id) end),
  'billing_profile', (select to_jsonb(b) - array['updated_by'] from public.subscription_billing_profiles b where b.school_id = p_school_id),
  'default_profile', (select jsonb_build_object('legal_name', t.school_name, 'address', concat_ws(', ', t.address_line_1, t.address_line_2, t.city_town), 'state', t.state, 'pincode', t.pincode, 'email', t.admin_email) from public.school_tenants t where t.school_id = p_school_id),
  'payments', private.sub_payment_rows(p_school_id, 100),
  'invoices', (select coalesce(jsonb_agg(to_jsonb(i) - array['attempt_id','payment_id'] order by i.issued_at desc, i.invoice_no desc), '[]') from public.subscription_invoices i where i.school_id = p_school_id),
  'changes', (select coalesce(jsonb_agg(jsonb_build_object('type', h.change_type, 'to', (select v.name from public.subscription_plan_versions v where v.id = h.to_version_id), 'at', h.created_at) order by h.id desc), '[]') from public.plan_change_history h where h.school_id = p_school_id),
  'notifications', (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'severity', n.severity, 'title', n.title, 'body', n.body, 'created_at', n.created_at, 'read', n.read_at is not null) order by n.id desc), '[]') from (select * from public.billing_notifications where school_id = p_school_id order by id desc limit 50) n));
end; $$;
create or replace function public.save_billing_profile(p_school_id text, p_profile jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
 perform private.sub_need_admin(p_school_id);
 insert into public.subscription_billing_profiles(school_id, legal_name, gstin, address, state, pincode, email, phone, updated_by, updated_at)
 values (p_school_id, btrim(p_profile->>'legal_name'), nullif(upper(btrim(p_profile->>'gstin')),''), btrim(p_profile->>'address'), btrim(p_profile->>'state'), nullif(btrim(p_profile->>'pincode'),''), nullif(btrim(p_profile->>'email'),''), nullif(btrim(p_profile->>'phone'),''), auth.uid(), now())
 on conflict (school_id) do update set legal_name = excluded.legal_name, gstin = excluded.gstin, address = excluded.address, state = excluded.state, pincode = excluded.pincode, email = excluded.email, phone = excluded.phone, updated_by = excluded.updated_by, updated_at = now();
 perform private.write_audit(p_school_id, 'subscription.billing_details_saved', 'Plan & Subscription', 'billing_profile', p_school_id, '{}'::jsonb);
end; $$;
create or replace function public.schedule_plan_change(p_school_id text, p_plan_code text, p_interval text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.school_subscriptions; p public.subscription_plans; pr jsonb;
begin
 perform private.sub_need_admin(p_school_id);
 select * into s from public.school_subscriptions where school_id = p_school_id for update;
 if s.next_attempt_id is not null then raise exception 'The next period is already paid.'; end if;
 if p_plan_code is null then
  if s.pending_source = 'radx' then raise exception 'This change was made by RADX. Contact RADX to discuss it.'; end if;
  update public.school_subscriptions set pending_plan_id = null, pending_version_id = null, pending_interval = null, pending_not_before = null, pending_source = null where id = s.id;
 else
  if private.sub_status(s) not in ('active','cancellation_scheduled') then raise exception 'A change can be scheduled only while a paid plan is active'; end if;
  select * into p from public.subscription_plans where code = p_plan_code;
  if p.id is null or p.id = s.plan_id or not private.sub_plan_open(p) then raise exception 'This plan is not available'; end if;
  pr := private.sub_plan_price(p_school_id, p.current_version_id, p_interval);
  if pr is null then raise exception 'This billing period is not available'; end if;
  update public.school_subscriptions set pending_plan_id = p.id, pending_version_id = p.current_version_id, pending_interval = p_interval, pending_not_before = null, pending_source = 'school' where id = s.id;
 end if;
 perform private.sub_event(p_school_id, case when p_plan_code is null then 'change.withdrawn' else 'change.scheduled' end, 'school', auth.uid(), jsonb_build_object('plan', p_plan_code, 'interval', p_interval));
 perform private.write_audit(p_school_id, 'subscription.change_scheduled', 'Plan & Subscription', 'subscription', p_school_id, jsonb_build_object('plan', p_plan_code, 'interval', p_interval));
 return jsonb_build_object('ok', true);
end; $$;
create or replace function public.set_subscription_cancellation(p_school_id text, p_cancel boolean, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.school_subscriptions;
begin
 perform private.sub_need_admin(p_school_id);
 select * into s from public.school_subscriptions where school_id = p_school_id for update;
 if p_cancel then
  if private.sub_status(s) <> 'active' or s.current_period_end is null then raise exception 'There is no active paid plan to cancel'; end if;
  update public.school_subscriptions set status = 'cancellation_scheduled', cancel_requested_at = now(), cancel_reason = left(p_reason,500) where id = s.id;
  perform private.sub_notify(p_school_id, 'cancellation_scheduled', 'info', 'Cancellation scheduled', 'Your plan keeps working until '||to_char(s.current_period_end at time zone 'Asia/Kolkata','DD Mon YYYY')||'. Your data is not deleted.', 'cancel:'||s.id||':'||extract(epoch from now())::bigint);
 else
  if private.sub_status(s) <> 'cancellation_scheduled' then raise exception 'There is no cancellation to withdraw'; end if;
  update public.school_subscriptions set status = 'active', cancel_requested_at = null, cancel_reason = null where id = s.id;
 end if;
 perform private.sub_event(p_school_id, case when p_cancel then 'cancellation.scheduled' else 'cancellation.withdrawn' end, 'school', auth.uid(), jsonb_build_object('reason', left(p_reason,500)));
 perform private.write_audit(p_school_id, case when p_cancel then 'subscription.cancellation_requested' else 'subscription.cancellation_withdrawn' end, 'Plan & Subscription', 'subscription', p_school_id, jsonb_build_object('reason', left(p_reason,500)));
 return jsonb_build_object('ok', true);
end; $$;
create or replace function public.mark_billing_notifications_read(p_school_id text)
returns void language plpgsql security definer set search_path = '' as $$
begin perform private.sub_need_admin(p_school_id); update public.billing_notifications set read_at = now() where school_id = p_school_id and read_at is null; end; $$;

-- The earlier "ask RADX to change my plan" request stays available for plans without an online price.
create or replace function public.request_enterprise_quote(p_school_id text, p_plan_code text, p_note text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_no text; v_name text;
begin
 perform private.sub_need_admin(p_school_id);
 select v.name into v_name from public.subscription_plans p join public.subscription_plan_versions v on v.id = p.current_version_id where p.code = p_plan_code and private.sub_plan_open(p);
 if v_name is null then raise exception 'This plan is not available'; end if;
 if exists (select 1 from public.school_subscription_requests where school_id = p_school_id and status = 'pending' and request_type = 'plan_change') then raise exception 'RADX is already working on your last request'; end if;
 v_no := private.new_request_token('PLN');
 insert into public.school_subscription_requests(school_id, request_token, request_type, requested_plan_code, confirmed_by, confirmed_at) values (p_school_id, v_no, 'plan_change', p_plan_code, auth.uid(), now());
 perform private.sub_event(p_school_id, 'quote.requested', 'school', auth.uid(), jsonb_build_object('plan', p_plan_code, 'note', left(p_note,500), 'request_no', v_no));
 return v_no;
end; $$;

------------------------------------------------------------------------------
-- 10. Who may call what
------------------------------------------------------------------------------
do $$ declare f record; begin
 for f in select p.oid::regprocedure sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname like 'sub\_%' loop
  execute format('revoke all on function %s from public, anon, authenticated', f.sig);
 end loop;
 grant execute on function private.sub_can_upload(text, jsonb) to authenticated;
 for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'sub\_internal\_%' loop
  execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  execute format('grant execute on function %s to service_role', f.sig);
 end loop;
 for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('get_school_entitlements','check_feature_access','check_student_limit','check_staff_limit','check_storage_limit',
   'check_ai_usage_limit','check_campus_limit','check_connector_access','get_subscription_usage','calculate_subscription_price','get_school_subscription','save_billing_profile','schedule_plan_change','set_subscription_cancellation','mark_billing_notifications_read','request_enterprise_quote') loop
  execute format('revoke all on function %s from public, anon', f.sig);
  execute format('grant execute on function %s to authenticated, service_role', f.sig);
 end loop;
end $$;
revoke all on function public.get_published_plans(text) from public;
grant execute on function public.get_published_plans(text) to anon, authenticated, service_role;

------------------------------------------------------------------------------
-- 11. Schools that already exist: carry the plan they have today, in monitor mode (nothing is blocked until RADX
--     switches that school to enforce). No trial is extended, no date and no status is changed.
------------------------------------------------------------------------------
do $$ declare t record; p public.subscription_plans; begin
 perform set_config('radx.sub_from_tenant', 'on', true);
 for t in select * from public.school_tenants x where not exists (select 1 from public.school_subscriptions s where s.school_id = x.school_id) loop
  select * into p from public.subscription_plans where code = coalesce(t.plan_code, 'BASIC');
  if p.id is null then select * into p from public.subscription_plans where code = 'BASIC'; end if;
  insert into public.school_subscriptions(school_id, plan_id, plan_version_id, status, billing_basis, trial_started_at, trial_ends_at, current_period_start, current_period_end, enforcement, admin_notes)
  values (t.school_id, p.id, p.current_version_id, case t.plan_status when 'trial' then 'trial' when 'active' then 'active' when 'expired' then 'expired' else 'payment_pending' end,
   case when t.plan_status = 'active' then 'complimentary' else 'none' end, t.trial_started_at, t.trial_ends_at, t.subscription_started_at, t.subscription_ends_at, 'monitor', 'Carried over from the plan set before subscriptions were introduced');
  perform private.sub_event(t.school_id, 'subscription.carried_over', 'system', null, jsonb_build_object('plan', p.code, 'status', t.plan_status), 'carried:'||t.school_id);
 end loop;
 perform set_config('radx.sub_from_tenant', '', true);
end $$;
-- Limits and names shown by the older screens follow the new catalogue.
create or replace function private.sub_sync_legacy_catalog(p_plan uuid)
returns void language sql security definer set search_path = '' as $$
 insert into public.acadamix_plan_catalog(plan_code, display_name, description, price_inr, billing_period, trial_days, storage_limit_bytes, user_limit, features, sort_order, updated_at)
 select p.code, v.name, v.description, pr.amount_paise / 100.0, case when pr.amount_paise is not null then pr.billing_interval end, v.trial_days,
  nullif((select limit_value from public.subscription_plan_limits where version_id = v.id and limit_key = 'storage_bytes'),0), nullif((select limit_value from public.subscription_plan_limits where version_id = v.id and limit_key = 'staff_accounts'),0)::int,
  array(select c.name from public.subscription_plan_features f join public.subscription_feature_catalog c on c.feature_key = f.feature_key where f.version_id = v.id and f.is_enabled and c.enforcement <> 'planned' order by c.sort_order), p.sort_order, now()
 from public.subscription_plans p join public.subscription_plan_versions v on v.id = p.current_version_id
 left join lateral (select amount_paise, billing_interval from public.subscription_plan_prices where version_id = v.id and is_enabled and billing_interval <> 'custom' order by months limit 1) pr on true
 where p.id = p_plan
 on conflict (plan_code) do update set display_name = excluded.display_name, description = excluded.description, price_inr = excluded.price_inr, billing_period = excluded.billing_period, trial_days = excluded.trial_days,
  storage_limit_bytes = excluded.storage_limit_bytes, user_limit = excluded.user_limit, features = excluded.features, sort_order = excluded.sort_order, updated_at = now();
$$;
revoke all on function private.sub_sync_legacy_catalog(uuid) from public, anon, authenticated;
select private.sub_sync_legacy_catalog(id) from public.subscription_plans;

-- Settings page was renamed; the new name stays Admin-only like the old one (same rule as 20261215130000).
create or replace function private.validate_school_role_pages()
returns trigger language plpgsql set search_path = '' as $$
begin
 if new.allowed_pages && array['Common Settings','Notifications','QR Attendance Passwords','Role Users','Audit Log','School Design',
     'School Profile','Common Setup','Users & Passwords','Data & Storage','Current Plan & Subscription','Subscription & Billing','Settings','AI Assistant Settings']::text[] then
  raise exception 'Settings pages are restricted to the school Admin';
 end if;
 if coalesce(array_length(new.allowed_pages,1),0)>60 or exists(select 1 from unnest(new.allowed_pages) p where length(btrim(p))=0 or length(p)>60) then
  raise exception 'Invalid page access list';
 end if;
 return new;
end; $$;
