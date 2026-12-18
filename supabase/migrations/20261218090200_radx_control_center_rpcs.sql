-- RADX Control Center - part 3: module RPCs.
-- Every function starts with private.platform_require(<permission>), which rejects calls that did not come through the
-- platform-admin Edge Function, callers that are not active platform admins, sessions without MFA (aal2) and missing permissions.
-- Writes are recorded in the hash-chained platform_audit_logs with previous/new values and a reason.

create or replace function private.cc_day(p_ts timestamptz)
returns date language sql immutable set search_path = '' as $$ select (p_ts at time zone 'Asia/Kolkata')::date $$;

create or replace function private.cc_from(p_day date)
returns timestamptz language sql immutable set search_path = '' as $$ select (p_day::timestamp at time zone 'Asia/Kolkata') $$;

-- Removes personal data patterns from free text (emails, phone numbers, Aadhaar-like numbers).
create or replace function private.cc_redact(p text)
returns text language sql immutable set search_path = '' as $$
 select regexp_replace(regexp_replace(regexp_replace(coalesce(p,''),
   '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[email]', 'g'),
   '(\+?\d[\d\s-]{8,}\d)', '[number]', 'g'),
   '\m\d{4}\s?\d{4}\s?\d{4}\M', '[id-number]', 'g');
$$;

create or replace function private.cc_mask_email(p text)
returns text language sql immutable set search_path = '' as $$
 select case when p is null or position('@' in p) = 0 then p
   else left(split_part(p,'@',1), 2) || repeat('*', greatest(length(split_part(p,'@',1)) - 2, 1)) || '@' || split_part(p,'@',2) end;
$$;

create or replace function private.cc_school_storage(p_school_id text)
returns bigint language sql stable security definer set search_path = '' as $$
 select coalesce(sum(coalesce((o.metadata->>'size')::bigint,0)),0)::bigint from storage.objects o where split_part(o.name,'/',1) = p_school_id;
$$;

create or replace function private.cc_school_limit(p_school_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object(
  'storage_limit_bytes', coalesce(l.storage_limit_bytes, case when p.storage_limit_bytes is null then null else p.storage_limit_bytes + coalesce(t.storage_extra_bytes,0) end),
  'storage_limit_source', case when l.storage_limit_bytes is not null then 'school override' when p.storage_limit_bytes is not null then 'plan' else 'not configured' end,
  'user_limit', coalesce(l.user_limit, p.user_limit),
  'student_limit', l.student_limit,
  'ai_daily_requests', coalesce(l.ai_daily_requests, a.daily_request_limit),
  'ai_monthly_tokens', coalesce(l.ai_monthly_tokens, a.monthly_token_limit),
  'sms_monthly', coalesce(l.sms_monthly, (select c.monthly_limit from public.sms_connections c where c.school_id = t.school_id)),
  'whatsapp_monthly', l.whatsapp_monthly,
  'email_monthly', l.email_monthly,
  'notes', l.notes)
 from public.school_tenants t
 left join public.platform_school_limits l on l.school_id = t.school_id
 left join public.acadamix_plan_catalog p on p.plan_code = t.plan_code
 left join public.ai_school_settings a on a.school_id = t.school_id
 where t.school_id = p_school_id;
$$;

------------------------------------------------------------------------------
-- Me / session
------------------------------------------------------------------------------
create or replace function public.cc_me()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require(null, true);
 return jsonb_build_object('user_id', v.user_id, 'email', v.email, 'full_name', v.full_name, 'role', v.role_code,
  'role_name', (select name from public.platform_roles where code = v.role_code), 'must_change_password', v.must_change_password,
  'permissions', case when v.role_code = 'super_owner' then (select jsonb_agg(code order by code) from public.platform_permissions)
     else (select coalesce(jsonb_agg(permission_code order by permission_code),'[]') from public.platform_role_permissions where role_code = v.role_code) end,
  'settings', (select jsonb_build_object('platform_name', platform_name, 'organisation_name', organisation_name, 'brand_color', brand_color, 'logo_url', logo_url,
     'maintenance_mode', maintenance_mode, 'session_idle_minutes', session_idle_minutes) from public.platform_settings where id),
  'unread_notifications', (select count(*) from public.platform_notifications n
     where not exists(select 1 from public.platform_notification_reads r where r.notification_id = n.id and r.admin_id = v.user_id)
       and n.created_at > now() - interval '90 days'));
end; $$;

------------------------------------------------------------------------------
-- Overview
------------------------------------------------------------------------------
create or replace function public.cc_overview(p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins; v_from date := coalesce(p_from, (now() at time zone 'Asia/Kolkata')::date - 29); v_to date := coalesce(p_to, (now() at time zone 'Asia/Kolkata')::date);
        v_f timestamptz; v_t timestamptz; v_res jsonb;
begin
 v := private.platform_require('overview.read');
 v_f := private.cc_from(v_from); v_t := private.cc_from(v_to + 1);
 select jsonb_build_object(
  'range', jsonb_build_object('from', v_from, 'to', v_to),
  'schools', (select jsonb_build_object('total', count(*), 'active', count(*) filter (where account_status = 'active' and plan_status in ('active','trial')),
     'suspended', count(*) filter (where account_status = 'suspended'), 'trial', count(*) filter (where plan_status = 'trial'),
     'paid_active', count(*) filter (where plan_status = 'active'), 'pending_payment', count(*) filter (where plan_status = 'pending_payment'),
     'expired', count(*) filter (where plan_status = 'expired' or (plan_status = 'trial' and trial_ends_at < now()) or (plan_status = 'active' and subscription_ends_at < now())),
     'setup_pending', count(*) filter (where plan_status = 'setup_pending')) from public.school_tenants),
  'people', (select jsonb_build_object('students', count(*) filter (where record_type = 'Student'), 'teachers', count(*) filter (where record_type = 'Teacher'),
     'staff', count(*) filter (where record_type not in ('Student','Teacher'))) from public.school_people),
  'users', (select jsonb_build_object('total', count(*), 'school_admins', (select count(*) from public.school_tenants where admin_user_id is not null),
     'role_users', (select count(*) from public.school_user_roles), 'platform_admins', (select count(*) from public.platform_admins)) from auth.users),
  'revenue', (select jsonb_build_object('total', coalesce(sum(amount - refunded_amount) filter (where status in ('captured','partially_refunded')),0),
     'in_range', coalesce(sum(amount - refunded_amount) filter (where status in ('captured','partially_refunded') and created_at >= v_f and created_at < v_t),0),
     'failed', count(*) filter (where status = 'failed'), 'pending', count(*) filter (where status in ('created','authorized')), 'records', count(*)) from public.platform_payments),
  'mrr', (select jsonb_build_object('value', sum(case p.billing_period when 'monthly' then p.price_inr when 'quarterly' then p.price_inr/3 when 'half_yearly' then p.price_inr/6 when 'yearly' then p.price_inr/12 else null end),
     'priced_subscriptions', count(*) filter (where p.price_inr is not null), 'active_subscriptions', count(*))
     from public.school_tenants t left join public.acadamix_plan_catalog p on p.plan_code = t.plan_code where t.plan_status = 'active' and t.account_status = 'active'),
  'storage', (select jsonb_build_object('bytes', coalesce(sum(coalesce((metadata->>'size')::bigint,0)),0), 'files', count(*)) from storage.objects),
  'ai', (select jsonb_build_object('requests', count(*), 'failed', count(*) filter (where status <> 'success'), 'tokens', coalesce(sum(coalesce(input_tokens,0)+coalesce(output_tokens,0)),0),
     'cost_usd', coalesce(sum(estimated_cost_usd),0)) from public.ai_usage_logs where created_at >= v_f and created_at < v_t),
  'api', (select jsonb_build_object('requests', count(*), 'errors', count(*) filter (where status >= 400)) from public.platform_api_requests where created_at >= v_f and created_at < v_t),
  'email', (select jsonb_build_object('total', count(*), 'sent', count(*) filter (where status in ('sent','delivered')), 'failed', count(*) filter (where status in ('failed','bounced')),
     'pending', count(*) filter (where status in ('queued','sending'))) from public.platform_email_logs where created_at >= v_f and created_at < v_t),
  'health', (select coalesce(jsonb_agg(jsonb_build_object('component', h.component, 'status', h.status, 'checked_at', h.checked_at) order by h.component), '[]')
     from (select distinct on (component) component, status, checked_at from public.platform_service_health order by component, checked_at desc) h),
  'requests_open', (select count(*) from public.platform_requests where status in ('new','under_review','in_progress')),
  'security_open', (select count(*) from public.platform_security_events where status in ('open','investigating')),
  'series', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'schools', s, 'students', st, 'ai', a) order by d), '[]') from (
     select g.d::date d,
      (select count(*) from public.school_tenants t where private.cc_day(t.created_at) = g.d::date) s,
      (select count(*) from public.school_people p where p.record_type = 'Student' and private.cc_day(p.created_at) = g.d::date) st,
      (select count(*) from public.ai_usage_logs l where private.cc_day(l.created_at) = g.d::date) a
     from generate_series(v_from, v_to, interval '1 day') g(d)) x),
  'recent_events', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'type', e.event_type, 'school_id', e.school_id, 'at', e.occurred_at, 'payload', e.payload) order by e.id desc), '[]')
     from (select * from public.platform_events where event_type not in ('ai.request.completed','file.uploaded') order by id desc limit 12) e)
 ) into v_res;
 return v_res;
end; $$;

------------------------------------------------------------------------------
-- Schools & tenants
------------------------------------------------------------------------------
create or replace function public.cc_schools_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require('schools.read');
 return coalesce((select jsonb_agg(jsonb_build_object(
   'school_id', t.school_id, 'school_name', t.school_name, 'short_name', t.school_short_name, 'logo_url', t.school_logo_url, 'logo_path', t.school_logo_path,
   'registered_at', t.created_at, 'address', concat_ws(', ', nullif(t.address_line_1,''), nullif(t.address_line_2,''), nullif(t.city_town,''), nullif(t.state,''), nullif(t.pincode,'')),
   'city', t.city_town, 'state', t.state, 'contact_email', t.admin_email, 'registration_number', t.registration_number,
   'plan_code', t.plan_code, 'plan_status', t.plan_status, 'trial_ends_at', t.trial_ends_at, 'subscription_ends_at', t.subscription_ends_at,
   'account_status', t.account_status, 'suspended_reason', t.suspended_reason,
   'students', (select count(*) from public.school_people p where p.school_id = t.school_id and p.record_type = 'Student'),
   'staff', (select count(*) from public.school_people p where p.school_id = t.school_id and p.record_type <> 'Student'),
   'storage_bytes', private.cc_school_storage(t.school_id),
   'storage_limit_bytes', private.cc_school_limit(t.school_id)->'storage_limit_bytes',
   'last_activity', greatest((select max(created_at) from public.school_audit_logs a where a.school_id = t.school_id),
       (select max(created_at) from public.ai_usage_logs a where a.school_id = t.school_id),
       (select max(occurred_at) from public.platform_events e where e.school_id = t.school_id and e.source <> 'backfill' and e.source <> 'scheduler'),
       (select max(u.last_sign_in_at) from auth.users u where u.id = t.admin_user_id))
  ) order by t.created_at desc) from public.school_tenants t), '[]'::jsonb);
end; $$;

create or replace function public.cc_school_detail(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins; t public.school_tenants; v_res jsonb;
begin
 v := private.platform_require('schools.read');
 select * into t from public.school_tenants where school_id = p_school_id;
 if t.school_id is null then raise exception 'School not found'; end if;
 select jsonb_build_object(
  'school', jsonb_build_object('school_id', t.school_id, 'school_name', t.school_name, 'short_name', t.school_short_name, 'registration_number', t.registration_number,
    'logo_url', t.school_logo_url, 'registered_at', t.created_at, 'address_line_1', t.address_line_1, 'address_line_2', t.address_line_2, 'city', t.city_town,
    'state', t.state, 'pincode', t.pincode, 'contact_email', t.admin_email, 'started_year', t.school_started_year,
    'declared', jsonb_build_object('students', t.student_strength, 'staff', t.staff_count, 'teachers', t.teacher_count, 'buses', t.bus_count),
    'account_status', t.account_status, 'suspended_at', t.suspended_at, 'suspended_reason', t.suspended_reason),
  'subscription', jsonb_build_object('plan_code', t.plan_code, 'plan_name', (select display_name from public.acadamix_plan_catalog where plan_code = t.plan_code),
    'plan_status', t.plan_status, 'plan_selected_at', t.plan_selected_at, 'trial_started_at', t.trial_started_at, 'trial_ends_at', t.trial_ends_at,
    'subscription_started_at', t.subscription_started_at, 'subscription_ends_at', t.subscription_ends_at, 'storage_extra_bytes', t.storage_extra_bytes,
    'discounts', (select coalesce(jsonb_agg(to_jsonb(d) order by d.created_at desc), '[]') from public.platform_discounts d where d.school_id = t.school_id)),
  'counts', (select jsonb_build_object('students', count(*) filter (where record_type = 'Student'), 'teachers', count(*) filter (where record_type = 'Teacher'),
     'staff', count(*) filter (where record_type not in ('Student','Teacher'))) from public.school_people where school_id = t.school_id),
  'students_by_standard', (select coalesce(jsonb_agg(jsonb_build_object('standard', s, 'count', n) order by s), '[]') from
     (select coalesce(details->>'standard','(not set)') s, count(*) n from public.school_people where school_id = t.school_id and record_type = 'Student' group by 1) x),
  'users', jsonb_build_object('admin_present', t.admin_user_id is not null,
     'role_users', (select count(*) from public.school_user_roles where school_id = t.school_id),
     'by_role', (select coalesce(jsonb_object_agg(role, n), '{}') from (select role, count(*) n from public.school_user_roles where school_id = t.school_id group by 1) x)),
  'storage', jsonb_build_object('used_bytes', private.cc_school_storage(t.school_id), 'limits', private.cc_school_limit(t.school_id),
     'by_bucket', (select coalesce(jsonb_agg(jsonb_build_object('bucket', bucket_id, 'bytes', b, 'files', n)), '[]') from
       (select bucket_id, sum(coalesce((metadata->>'size')::bigint,0)) b, count(*) n from storage.objects where split_part(name,'/',1) = t.school_id group by 1) x)),
  'limits', private.cc_school_limit(t.school_id),
  'ai', jsonb_build_object('settings', (select to_jsonb(a) - 'last_verification' from public.ai_school_settings a where a.school_id = t.school_id),
     'last_30_days', (select jsonb_build_object('requests', count(*), 'failed', count(*) filter (where status <> 'success'),
        'tokens', coalesce(sum(coalesce(input_tokens,0)+coalesce(output_tokens,0)),0), 'cost_usd', coalesce(sum(estimated_cost_usd),0))
        from public.ai_usage_logs where school_id = t.school_id and created_at > now() - interval '30 days')),
  'payments', (select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at desc), '[]') from public.platform_payments p where p.school_id = t.school_id),
  'requests', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'request_no', r.request_no, 'category', r.category, 'title', r.title, 'status', r.status,
     'priority', r.priority, 'created_at', r.created_at) order by r.created_at desc), '[]') from public.platform_requests r where r.school_id = t.school_id),
  'security', jsonb_build_object(
     'events', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'severity', s.severity, 'status', s.status, 'created_at', s.created_at) order by s.id desc), '[]')
        from public.platform_security_events s where s.school_id = t.school_id),
     'role_accounts_pending_password', (select count(*) from public.school_user_roles where school_id = t.school_id and must_change_password),
     'role_accounts_inactive', (select count(*) from public.school_user_roles where school_id = t.school_id and status <> 'active'),
     'admin_last_sign_in', (select last_sign_in_at from auth.users where id = t.admin_user_id)),
  'activity', (select coalesce(jsonb_agg(x order by x->>'at' desc), '[]') from (
     select jsonb_build_object('source','school','at', a.created_at, 'action', a.action, 'module', a.module, 'result', a.result) x
       from public.school_audit_logs a where a.school_id = t.school_id order by a.created_at desc limit 40) y),
  'events', (select coalesce(jsonb_agg(jsonb_build_object('type', e.event_type, 'at', e.occurred_at, 'payload', e.payload) order by e.id desc), '[]')
     from (select * from public.platform_events where school_id = t.school_id order by id desc limit 40) e),
  'platform_audit', (select coalesce(jsonb_agg(jsonb_build_object('at', l.created_at, 'admin', l.admin_email, 'action', l.action, 'reason', l.reason,
     'previous', l.previous_value, 'new', l.new_value, 'outcome', l.outcome) order by l.id desc), '[]')
     from (select * from public.platform_audit_logs where school_id = t.school_id order by id desc limit 50) l),
  'location', (select to_jsonb(x) from public.platform_school_locations x where x.school_id = t.school_id),
  'plans', (select coalesce(jsonb_agg(jsonb_build_object('code', plan_code, 'name', display_name) order by sort_order), '[]') from public.acadamix_plan_catalog)
 ) into v_res;
 return v_res;
end; $$;

-- Opening a school's people is sensitive: separate permission, a reason, and an audit row for every access.
create or replace function public.cc_school_people(p_school_id text, p_kind text, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; v_res jsonb;
begin
 v := private.platform_require('schools.data');
 v_reason := private.platform_need_reason(p_reason);
 if not exists(select 1 from public.school_tenants where school_id = p_school_id) then raise exception 'School not found'; end if;
 if p_kind = 'users' then
  select jsonb_build_object('admin', (select jsonb_build_object('email', private.cc_mask_email(u.email), 'created_at', u.created_at, 'last_sign_in_at', u.last_sign_in_at,
      'confirmed', u.email_confirmed_at is not null) from public.school_tenants t join auth.users u on u.id = t.admin_user_id where t.school_id = p_school_id),
   'role_users', (select coalesce(jsonb_agg(jsonb_build_object('email', private.cc_mask_email(r.email), 'role', r.role, 'status', r.status, 'person_id', r.person_id,
      'pages', coalesce(array_length(r.allowed_pages,1),0), 'must_change_password', r.must_change_password, 'created_at', r.created_at,
      'last_sign_in_at', (select last_sign_in_at from auth.users where id = r.user_id)) order by r.created_at), '[]')
     from public.school_user_roles r where r.school_id = p_school_id)) into v_res;
 elsif p_kind = 'students' then
  select coalesce(jsonb_agg(jsonb_build_object('person_id', p.person_id, 'name', p.full_name, 'standard', p.details->>'standard', 'section', p.details->>'section',
     'admitted_at', p.created_at) order by p.details->>'standard', p.details->>'section', p.full_name), '[]')
   into v_res from (select * from public.school_people where school_id = p_school_id and record_type = 'Student' limit 2000) p;
 elsif p_kind = 'staff' then
  select coalesce(jsonb_agg(jsonb_build_object('person_id', p.person_id, 'name', p.full_name, 'type', p.record_type, 'added_at', p.created_at) order by p.record_type, p.full_name), '[]')
   into v_res from (select * from public.school_people where school_id = p_school_id and record_type <> 'Student' limit 2000) p;
 else raise exception 'Unknown list'; end if;
 perform private.platform_audit(v, 'school.data_viewed', 'school_people', p_kind, p_school_id, null, jsonb_build_object('list', p_kind), v_reason);
 return v_res;
end; $$;

create or replace function public.cc_school_action(p_school_id text, p_action text, p_params jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; t public.school_tenants; n public.school_tenants; v_reason text; v_days int; v_months int; v_prev jsonb; v_new jsonb;
begin
 v := private.platform_require(case when p_action in ('change_plan','extend_subscription','set_subscription_status') then 'billing.manage'
   when p_action = 'set_limits' then 'usage.manage' else 'schools.manage' end);
 v_reason := private.platform_need_reason(p_reason);
 select * into t from public.school_tenants where school_id = p_school_id for update;
 if t.school_id is null then raise exception 'School not found'; end if;

 if p_action = 'suspend' then
  if t.account_status = 'suspended' then raise exception 'School is already suspended'; end if;
  update public.school_tenants set account_status = 'suspended', suspended_at = now(), suspended_reason = v_reason where school_id = p_school_id returning * into n;
  v_prev := jsonb_build_object('account_status', t.account_status); v_new := jsonb_build_object('account_status', 'suspended');
 elsif p_action = 'reactivate' then
  if t.account_status <> 'suspended' then raise exception 'School is not suspended'; end if;
  update public.school_tenants set account_status = 'active', suspended_at = null, suspended_reason = null where school_id = p_school_id returning * into n;
  v_prev := jsonb_build_object('account_status', 'suspended', 'reason', t.suspended_reason); v_new := jsonb_build_object('account_status', 'active');
 elsif p_action = 'extend_trial' then
  v_days := (p_params->>'days')::int;
  if v_days is null or v_days < 1 or v_days > 90 then raise exception 'Trial extension must be 1-90 days'; end if;
  if t.plan_status not in ('trial','expired','setup_pending') then raise exception 'Only schools on trial (or expired trials) can get a trial extension'; end if;
  update public.school_tenants set plan_status = 'trial', trial_started_at = coalesce(trial_started_at, now()),
    trial_ends_at = greatest(coalesce(trial_ends_at, now()), now()) + make_interval(days => v_days) where school_id = p_school_id returning * into n;
  v_prev := jsonb_build_object('plan_status', t.plan_status, 'trial_ends_at', t.trial_ends_at); v_new := jsonb_build_object('plan_status', n.plan_status, 'trial_ends_at', n.trial_ends_at);
 elsif p_action = 'change_plan' then
  if not exists(select 1 from public.acadamix_plan_catalog where plan_code = p_params->>'plan_code') then raise exception 'Unknown plan'; end if;
  if coalesce(p_params->>'plan_status','active') not in ('trial','pending_payment','active','expired') then raise exception 'Invalid plan status'; end if;
  update public.school_tenants set plan_code = p_params->>'plan_code', plan_status = coalesce(p_params->>'plan_status','active'), plan_selected_at = now(),
    subscription_started_at = case when coalesce(p_params->>'plan_status','active') = 'active' then coalesce((p_params->>'starts_at')::timestamptz, now()) else subscription_started_at end,
    subscription_ends_at = case when coalesce(p_params->>'plan_status','active') = 'active' then (p_params->>'ends_at')::timestamptz else subscription_ends_at end
  where school_id = p_school_id returning * into n;
  v_prev := jsonb_build_object('plan_code', t.plan_code, 'plan_status', t.plan_status, 'subscription_ends_at', t.subscription_ends_at);
  v_new := jsonb_build_object('plan_code', n.plan_code, 'plan_status', n.plan_status, 'subscription_ends_at', n.subscription_ends_at);
 elsif p_action = 'extend_subscription' then
  v_months := coalesce((p_params->>'months')::int, 0); v_days := coalesce((p_params->>'days')::int, 0);
  if v_months < 0 or v_days < 0 or (v_months = 0 and v_days = 0) or v_months > 36 or v_days > 365 then raise exception 'Enter a valid extension'; end if;
  if t.plan_status <> 'active' and t.plan_status <> 'expired' then raise exception 'Only active or expired subscriptions can be extended'; end if;
  update public.school_tenants set plan_status = 'active', subscription_started_at = coalesce(subscription_started_at, now()),
    subscription_ends_at = greatest(coalesce(subscription_ends_at, now()), now()) + make_interval(months => v_months, days => v_days)
  where school_id = p_school_id returning * into n;
  v_prev := jsonb_build_object('plan_status', t.plan_status, 'subscription_ends_at', t.subscription_ends_at);
  v_new := jsonb_build_object('plan_status', n.plan_status, 'subscription_ends_at', n.subscription_ends_at);
 elsif p_action = 'set_subscription_status' then
  if p_params->>'plan_status' not in ('active','expired','pending_payment') then raise exception 'Invalid subscription status'; end if;
  update public.school_tenants set plan_status = p_params->>'plan_status' where school_id = p_school_id returning * into n;
  v_prev := jsonb_build_object('plan_status', t.plan_status); v_new := jsonb_build_object('plan_status', n.plan_status);
 elsif p_action = 'set_limits' then
  select to_jsonb(l) into v_prev from public.platform_school_limits l where l.school_id = p_school_id;
  insert into public.platform_school_limits as l(school_id, storage_limit_bytes, user_limit, student_limit, ai_daily_requests, ai_monthly_tokens, sms_monthly, whatsapp_monthly, email_monthly, notes, updated_by, updated_at)
  values (p_school_id, (p_params->>'storage_limit_bytes')::bigint, (p_params->>'user_limit')::int, (p_params->>'student_limit')::int, (p_params->>'ai_daily_requests')::int,
    (p_params->>'ai_monthly_tokens')::bigint, (p_params->>'sms_monthly')::int, (p_params->>'whatsapp_monthly')::int, (p_params->>'email_monthly')::int, left(p_params->>'notes',500), v.user_id, now())
  on conflict (school_id) do update set storage_limit_bytes = excluded.storage_limit_bytes, user_limit = excluded.user_limit, student_limit = excluded.student_limit,
    ai_daily_requests = excluded.ai_daily_requests, ai_monthly_tokens = excluded.ai_monthly_tokens, sms_monthly = excluded.sms_monthly, whatsapp_monthly = excluded.whatsapp_monthly,
    email_monthly = excluded.email_monthly, notes = excluded.notes, updated_by = excluded.updated_by, updated_at = now()
  returning to_jsonb(l) into v_new;
  -- AI limits are enforced by the Acadamix AI service from ai_school_settings: keep them in step.
  if p_params ? 'ai_daily_requests' or p_params ? 'ai_monthly_tokens' then
   update public.ai_school_settings set daily_request_limit = coalesce((p_params->>'ai_daily_requests')::int, daily_request_limit),
     monthly_token_limit = coalesce((p_params->>'ai_monthly_tokens')::bigint, monthly_token_limit), updated_at = now() where school_id = p_school_id;
  end if;
 else
  raise exception 'Unknown action';
 end if;
 perform private.platform_audit(v, 'school.'||p_action, 'school', p_school_id, p_school_id, v_prev, v_new, v_reason);
 return jsonb_build_object('ok', true, 'previous', v_prev, 'new', v_new);
end; $$;

------------------------------------------------------------------------------
-- Users
------------------------------------------------------------------------------
create or replace function public.cc_users_list(p_search text default null, p_kind text default null, p_page int default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins; v_rows jsonb; v_total int;
begin
 v := private.platform_require('users.read');
 with base as (
  select u.id, u.email, u.created_at, u.last_sign_in_at, u.email_confirmed_at is not null confirmed, u.banned_until,
   case when pa.user_id is not null then 'platform_admin' when t.school_id is not null then 'school_admin' when r.school_id is not null then 'school_role' else 'unlinked' end kind,
   coalesce(t.school_id, r.school_id) school_id, coalesce(pa.role_code, r.role, case when t.school_id is not null then 'Admin' end) role,
   coalesce(pa.status, r.status, 'active') status,
   (select count(*) from auth.mfa_factors f where f.user_id = u.id and f.status = 'verified') > 0 mfa
  from auth.users u
  left join public.platform_admins pa on pa.user_id = u.id
  left join public.school_tenants t on t.admin_user_id = u.id
  left join lateral (select school_id, role, status from public.school_user_roles x where x.user_id = u.id limit 1) r on true
 ), f as (
  select b.*, (select school_name from public.school_tenants s where s.school_id = b.school_id) school_name from base b
  where (p_kind is null or p_kind = '' or b.kind = p_kind)
    and (p_search is null or p_search = '' or b.email ilike '%'||p_search||'%' or b.school_id ilike '%'||p_search||'%')
 )
 select (select count(*) from f), coalesce((select jsonb_agg(jsonb_build_object('id', id, 'email', private.cc_mask_email(email), 'kind', kind, 'school_id', school_id,
   'school_name', school_name, 'role', role, 'status', status, 'mfa', mfa, 'confirmed', confirmed, 'banned', banned_until > now(), 'created_at', created_at,
   'last_sign_in_at', last_sign_in_at) order by created_at desc) from (select * from f order by created_at desc limit 50 offset greatest(p_page,0)*50) p), '[]')
 into v_total, v_rows;
 return jsonb_build_object('total', v_total, 'rows', v_rows, 'page', p_page,
  'summary', (select jsonb_build_object('total', count(*), 'signed_in_7d', count(*) filter (where last_sign_in_at > now() - interval '7 days'),
    'signed_in_30d', count(*) filter (where last_sign_in_at > now() - interval '30 days'), 'unconfirmed', count(*) filter (where email_confirmed_at is null)) from auth.users));
end; $$;

------------------------------------------------------------------------------
-- Analytics (daily series from recorded data, with comparison period)
------------------------------------------------------------------------------
create or replace function public.cc_analytics(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins; v_from date := coalesce(p_from, (now() at time zone 'Asia/Kolkata')::date - 29); v_to date := coalesce(p_to, (now() at time zone 'Asia/Kolkata')::date);
        v_len int; v_pf date; v_pt date;
begin
 v := private.platform_require('analytics.read');
 if v_to < v_from then raise exception 'End date is before start date'; end if;
 if v_to - v_from > 730 then raise exception 'Choose a range of two years or less'; end if;
 v_len := v_to - v_from + 1; v_pt := v_from - 1; v_pf := v_from - v_len;
 return (with days as (select g::date d from generate_series(v_pf, v_to, interval '1 day') g),
  src as (
   select private.cc_day(created_at) d, 'schools_registered' m, 1::numeric val from public.school_tenants
   union all select private.cc_day(created_at), 'students_admitted', 1 from public.school_people where record_type = 'Student'
   union all select private.cc_day(created_at), 'users_created', 1 from auth.users
   union all select private.cc_day(subscription_started_at), 'subscriptions_started', 1 from public.school_tenants where subscription_started_at is not null
   union all select private.cc_day(created_at), 'revenue', amount - refunded_amount from public.platform_payments where status in ('captured','partially_refunded')
   union all select private.cc_day(created_at), 'ai_requests', 1 from public.ai_usage_logs
   union all select private.cc_day(created_at), 'ai_tokens', coalesce(input_tokens,0)+coalesce(output_tokens,0) from public.ai_usage_logs
   union all select private.cc_day(created_at), 'files_uploaded', 1 from storage.objects
   union all select private.cc_day(created_at), 'storage_added_bytes', coalesce((metadata->>'size')::bigint,0) from storage.objects
   union all select private.cc_day(created_at), 'api_requests', 1 from public.platform_api_requests
   union all select private.cc_day(created_at), 'school_activity', 1 from public.school_audit_logs
   union all select day, 'active_users', value from public.platform_usage_daily where metric = 'active_users' and school_id = ''
  ),
  agg as (select s.d, s.m, sum(s.val) val from src s where s.d between v_pf and v_to group by 1,2)
  select jsonb_build_object(
   'range', jsonb_build_object('from', v_from, 'to', v_to, 'previous_from', v_pf, 'previous_to', v_pt),
   'series', (select coalesce(jsonb_agg(jsonb_build_object('day', d.d) || coalesce((select jsonb_object_agg(a.m, a.val) from agg a where a.d = d.d), '{}') order by d.d), '[]')
     from days d where d.d >= v_from),
   'totals', (select coalesce(jsonb_object_agg(m, val), '{}') from (select m, sum(val) val from agg where d >= v_from group by m) x),
   'previous_totals', (select coalesce(jsonb_object_agg(m, val), '{}') from (select m, sum(val) val from agg where d <= v_pt group by m) x),
   'cumulative_start', jsonb_build_object(
     'schools', (select count(*) from public.school_tenants where private.cc_day(created_at) < v_from),
     'students', (select count(*) from public.school_people where record_type = 'Student' and private.cc_day(created_at) < v_from),
     'storage_bytes', (select coalesce(sum(coalesce((metadata->>'size')::bigint,0)),0) from storage.objects where private.cc_day(created_at) < v_from)),
   'active_users_tracking_since', (select min(day) from public.platform_usage_daily where metric = 'active_users'),
   'by_state', (select coalesce(jsonb_agg(jsonb_build_object('state', coalesce(nullif(btrim(state),''),'(not set)'), 'schools', n) order by n desc), '[]')
     from (select state, count(*) n from public.school_tenants group by 1) x),
   'by_plan', (select coalesce(jsonb_agg(jsonb_build_object('plan', coalesce(plan_code,'(none)'), 'status', plan_status, 'schools', n)), '[]')
     from (select plan_code, plan_status, count(*) n from public.school_tenants group by 1,2) x)
  ));
end; $$;

------------------------------------------------------------------------------
-- Database
------------------------------------------------------------------------------
create or replace function public.cc_database_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins; v_res jsonb; v_stmts jsonb := '[]'; v_migr jsonb := '[]';
begin
 v := private.platform_require('database.read');
 begin
  execute $q$select coalesce(jsonb_agg(x), '[]') from (select left(regexp_replace(query, '\s+', ' ', 'g'), 220) query, calls, round(mean_exec_time::numeric, 2) mean_ms,
     round(total_exec_time::numeric, 0) total_ms, rows from extensions.pg_stat_statements
     where query not ilike '%pg_stat_statements%' order by total_exec_time desc limit 15) x$q$ into v_stmts;
 exception when others then v_stmts := jsonb_build_array(jsonb_build_object('error', 'pg_stat_statements is not readable: '||sqlerrm)); end;
 begin
  execute $q$select coalesce(jsonb_agg(jsonb_build_object('version', version, 'name', name) order by version desc), '[]') from supabase_migrations.schema_migrations$q$ into v_migr;
 exception when others then v_migr := '[]'; end;
 select jsonb_build_object(
  'database', jsonb_build_object('size_bytes', pg_database_size(current_database()), 'version', current_setting('server_version'),
     'max_connections', current_setting('max_connections')::int, 'checked_at', now(),
     'uptime_since', pg_postmaster_start_time()),
  'connections', (select coalesce(jsonb_object_agg(coalesce(state,'background'), n), '{}') from (select state, count(*) n from pg_stat_activity group by 1) x),
  'tables', (select coalesce(jsonb_agg(jsonb_build_object('schema', s.schemaname, 'table', s.relname, 'rows', s.n_live_tup, 'dead_rows', s.n_dead_tup,
     'size_bytes', pg_total_relation_size(s.relid), 'rls', c.relrowsecurity, 'policies', (select count(*) from pg_policies p where p.schemaname = s.schemaname and p.tablename = s.relname),
     'seq_scans', s.seq_scan, 'idx_scans', s.idx_scan, 'last_autovacuum', s.last_autovacuum, 'last_autoanalyze', s.last_autoanalyze) order by pg_total_relation_size(s.relid) desc), '[]')
     from pg_stat_user_tables s join pg_class c on c.oid = s.relid where s.schemaname in ('public','private','storage')),
  'cache_hit_ratio', (select round(100.0 * sum(blks_hit) / nullif(sum(blks_hit) + sum(blks_read), 0), 2) from pg_stat_database where datname = current_database()),
  'deadlocks', (select deadlocks from pg_stat_database where datname = current_database()),
  'conflicts', (select conflicts from pg_stat_database where datname = current_database()),
  'rolled_back', (select xact_rollback from pg_stat_database where datname = current_database()),
  'committed', (select xact_commit from pg_stat_database where datname = current_database()),
  'long_running', (select coalesce(jsonb_agg(jsonb_build_object('pid', pid, 'state', state, 'seconds', extract(epoch from now() - query_start)::int, 'query', left(query, 160))), '[]')
     from pg_stat_activity where state = 'active' and query_start < now() - interval '30 seconds' and pid <> pg_backend_pid()),
  'statements', v_stmts,
  'migrations', v_migr,
  'cron_jobs', (select coalesce(jsonb_agg(jsonb_build_object('job', j.jobname, 'schedule', j.schedule, 'active', j.active,
     'last_run', (select jsonb_build_object('status', d.status, 'start', d.start_time, 'message', left(d.return_message, 200)) from cron.job_run_details d where d.jobid = j.jobid order by d.start_time desc limit 1),
     'failures_24h', (select count(*) from cron.job_run_details d where d.jobid = j.jobid and d.status = 'failed' and d.start_time > now() - interval '24 hours')) order by j.jobname), '[]') from cron.job j),
  'backups', jsonb_build_object('available', false, 'detail', 'Backup status is not visible from inside the database. The Edge Function reads it when SUPABASE_MANAGEMENT_TOKEN is configured.')
 ) into v_res;
 return v_res;
end; $$;

-- Read-only row explorer for public tables. Personal/secret columns are masked; JSON columns are summarised. Audited.
create or replace function public.cc_database_preview(p_table text, p_limit int, p_offset int, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; v_rows jsonb; v_cols jsonb; v_lim int := least(greatest(coalesce(p_limit,25),1),100); v_off int := greatest(coalesce(p_offset,0),0);
        v_mask text := '(phone|mobile|email|password|secret|token|hash|otp|key|aadhaar|aadhar|address|dob|birth|guardian|parent|salary|account|ifsc|ip|content|api_content|payload|signature|recipient|rendered|variable|imei|sim)';
begin
 v := private.platform_require('database.explore');
 v_reason := private.platform_need_reason(p_reason);
 if not exists(select 1 from pg_tables where schemaname = 'public' and tablename = p_table) then raise exception 'Only tables in the public schema can be explored'; end if;
 select jsonb_agg(jsonb_build_object('name', column_name, 'type', data_type, 'masked', column_name ~* v_mask or data_type in ('jsonb','json')) order by ordinal_position)
  into v_cols from information_schema.columns where table_schema = 'public' and table_name = p_table;
 execute format($q$select coalesce(jsonb_agg((select jsonb_object_agg(k, case
     when k ~* %L then to_jsonb('[masked]'::text)
     when jsonb_typeof(val) in ('object','array') then to_jsonb('[json '||jsonb_typeof(val)||']')
     when jsonb_typeof(val) = 'string' and length(val #>> '{}') > 120 then to_jsonb(left(val #>> '{}', 120)||'...')
     else val end) from jsonb_each(to_jsonb(t)) as e(k, val))), '[]')
   from (select * from public.%I limit %s offset %s) t$q$, v_mask, p_table, v_lim, v_off) into v_rows;
 perform private.platform_audit(v, 'database.preview', 'table', p_table, null, null, jsonb_build_object('limit', v_lim, 'offset', v_off), v_reason);
 return jsonb_build_object('table', p_table, 'columns', v_cols, 'rows', v_rows, 'limit', v_lim, 'offset', v_off,
  'total_estimate', (select n_live_tup from pg_stat_user_tables where schemaname = 'public' and relname = p_table));
end; $$;

------------------------------------------------------------------------------
-- Storage
------------------------------------------------------------------------------
create or replace function public.cc_storage_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require('storage.read');
 return jsonb_build_object(
  'total', (select jsonb_build_object('bytes', coalesce(sum(coalesce((metadata->>'size')::bigint,0)),0), 'files', count(*)) from storage.objects),
  'buckets', (select coalesce(jsonb_agg(jsonb_build_object('bucket', b.id, 'public', b.public, 'file_size_limit', b.file_size_limit,
     'bytes', coalesce(x.bytes,0), 'files', coalesce(x.files,0)) order by b.id), '[]')
     from storage.buckets b left join (select bucket_id, sum(coalesce((metadata->>'size')::bigint,0)) bytes, count(*) files from storage.objects group by 1) x on x.bucket_id = b.id),
  'schools', (select coalesce(jsonb_agg(jsonb_build_object('school_id', t.school_id, 'school_name', t.school_name, 'plan_code', t.plan_code,
     'bytes', private.cc_school_storage(t.school_id), 'files', (select count(*) from storage.objects o where split_part(o.name,'/',1) = t.school_id),
     'limit_bytes', private.cc_school_limit(t.school_id)->'storage_limit_bytes', 'limit_source', private.cc_school_limit(t.school_id)->>'storage_limit_source',
     'extra_bytes', t.storage_extra_bytes) order by private.cc_school_storage(t.school_id) desc), '[]') from public.school_tenants t),
  'unattributed', (select jsonb_build_object('bytes', coalesce(sum(coalesce((metadata->>'size')::bigint,0)),0), 'files', count(*)) from storage.objects o
     where not exists(select 1 from public.school_tenants t where t.school_id = split_part(o.name,'/',1))),
  'large_files', (select coalesce(jsonb_agg(jsonb_build_object('bucket', bucket_id, 'name', name, 'bytes', coalesce((metadata->>'size')::bigint,0), 'mimetype', metadata->>'mimetype',
     'school_id', split_part(name,'/',1), 'created_at', created_at, 'updated_at', updated_at, 'last_accessed_at', last_accessed_at) order by coalesce((metadata->>'size')::bigint,0) desc), '[]')
     from (select * from storage.objects order by coalesce((metadata->>'size')::bigint,0) desc limit 25) o),
  'uploads_by_day', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'files', n, 'bytes', b) order by d), '[]') from
     (select private.cc_day(created_at) d, count(*) n, sum(coalesce((metadata->>'size')::bigint,0)) b from storage.objects where created_at > now() - interval '90 days' group by 1) x),
  'by_mimetype', (select coalesce(jsonb_agg(jsonb_build_object('type', coalesce(m,'unknown'), 'files', n, 'bytes', b) order by b desc), '[]') from
     (select metadata->>'mimetype' m, count(*) n, sum(coalesce((metadata->>'size')::bigint,0)) b from storage.objects group by 1) x),
  'packages', (select coalesce(jsonb_agg(to_jsonb(p) order by p.sort_order), '[]') from public.acadamix_storage_packages p),
  'plans', (select coalesce(jsonb_agg(jsonb_build_object('code', plan_code, 'name', display_name, 'storage_limit_bytes', storage_limit_bytes) order by sort_order), '[]') from public.acadamix_plan_catalog),
  'notes', jsonb_build_array('Sizes come from storage object metadata (exact for stored files).',
     'Downloads are not recorded per file by Supabase Storage in the database; last_accessed_at is shown where Storage sets it.')
 );
end; $$;

create or replace function public.cc_storage_action(p_action text, p_params jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; v_prev jsonb; v_new jsonb; v_school text;
begin
 v := private.platform_require('storage.manage');
 v_reason := private.platform_need_reason(p_reason);
 if p_action = 'set_extra' then
  v_school := p_params->>'school_id';
  select jsonb_build_object('storage_extra_bytes', storage_extra_bytes) into v_prev from public.school_tenants where school_id = v_school;
  if v_prev is null then raise exception 'School not found'; end if;
  if (p_params->>'extra_bytes')::bigint < 0 then raise exception 'Extra storage cannot be negative'; end if;
  update public.school_tenants set storage_extra_bytes = (p_params->>'extra_bytes')::bigint where school_id = v_school;
  v_new := jsonb_build_object('storage_extra_bytes', (p_params->>'extra_bytes')::bigint);
 elsif p_action = 'upsert_package' then
  if coalesce(p_params->>'package_code','') !~ '^[A-Z0-9_]{2,30}$' then raise exception 'Package code must be 2-30 capital letters, digits or _'; end if;
  select to_jsonb(p) into v_prev from public.acadamix_storage_packages p where p.package_code = p_params->>'package_code';
  if v_prev is null then
   insert into public.acadamix_storage_packages(package_code, display_name, extra_bytes, price_inr, billing_period, is_active, sort_order)
   values (p_params->>'package_code', p_params->>'display_name', (p_params->>'extra_bytes')::bigint, (p_params->>'price_inr')::numeric,
     coalesce(p_params->>'billing_period','yearly'), coalesce((p_params->>'is_active')::boolean, true), coalesce((p_params->>'sort_order')::int, 100))
   returning to_jsonb(acadamix_storage_packages.*) into v_new;
  else
   update public.acadamix_storage_packages set display_name = coalesce(p_params->>'display_name', display_name), extra_bytes = coalesce((p_params->>'extra_bytes')::bigint, extra_bytes),
     price_inr = (p_params->>'price_inr')::numeric, billing_period = coalesce(p_params->>'billing_period', billing_period),
     is_active = coalesce((p_params->>'is_active')::boolean, is_active), sort_order = coalesce((p_params->>'sort_order')::int, sort_order)
   where package_code = p_params->>'package_code' returning to_jsonb(acadamix_storage_packages.*) into v_new;
  end if;
 else raise exception 'Unknown action'; end if;
 perform private.platform_audit(v, 'storage.'||p_action, 'storage', coalesce(v_school, p_params->>'package_code'), v_school, v_prev, v_new, v_reason);
 return jsonb_build_object('ok', true, 'new', v_new);
end; $$;

------------------------------------------------------------------------------
-- AI & agents
------------------------------------------------------------------------------
create or replace function public.cc_ai_overview(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins; v_f timestamptz; v_t timestamptz;
begin
 v := private.platform_require('ai.read');
 v_f := private.cc_from(coalesce(p_from, (now() at time zone 'Asia/Kolkata')::date - 29));
 v_t := private.cc_from(coalesce(p_to, (now() at time zone 'Asia/Kolkata')::date) + 1);
 return jsonb_build_object(
  'totals', (select jsonb_build_object('requests', count(*), 'failed', count(*) filter (where status <> 'success'),
     'input_tokens', coalesce(sum(input_tokens),0), 'output_tokens', coalesce(sum(output_tokens),0), 'cost_usd', coalesce(sum(estimated_cost_usd),0),
     'avg_latency_ms', round(avg(latency_ms)), 'p95_latency_ms', percentile_cont(0.95) within group (order by latency_ms)) from public.ai_usage_logs where created_at >= v_f and created_at < v_t),
  'by_school', (select coalesce(jsonb_agg(jsonb_build_object('school_id', school_id, 'school_name', (select school_name from public.school_tenants t where t.school_id = x.school_id),
     'requests', n, 'failed', f, 'tokens', tk, 'cost_usd', c) order by n desc), '[]') from
     (select school_id, count(*) n, count(*) filter (where status <> 'success') f, sum(coalesce(input_tokens,0)+coalesce(output_tokens,0)) tk, sum(estimated_cost_usd) c
      from public.ai_usage_logs where created_at >= v_f and created_at < v_t group by 1) x),
  'by_model', (select coalesce(jsonb_agg(jsonb_build_object('provider', provider, 'model', model, 'requests', n, 'failed', f, 'tokens', tk, 'cost_usd', c, 'avg_latency_ms', lat) order by n desc), '[]') from
     (select provider, model, count(*) n, count(*) filter (where status <> 'success') f, sum(coalesce(input_tokens,0)+coalesce(output_tokens,0)) tk, sum(estimated_cost_usd) c, round(avg(latency_ms)) lat
      from public.ai_usage_logs where created_at >= v_f and created_at < v_t group by 1,2) x),
  'by_day', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'requests', n, 'failed', f, 'tokens', tk) order by d), '[]') from
     (select private.cc_day(created_at) d, count(*) n, count(*) filter (where status <> 'success') f, sum(coalesce(input_tokens,0)+coalesce(output_tokens,0)) tk
      from public.ai_usage_logs where created_at >= v_f and created_at < v_t group by 1) x),
  'by_month', (select coalesce(jsonb_agg(jsonb_build_object('month', m, 'requests', n, 'tokens', tk, 'cost_usd', c) order by m), '[]') from
     (select to_char(created_at at time zone 'Asia/Kolkata', 'YYYY-MM') m, count(*) n, sum(coalesce(input_tokens,0)+coalesce(output_tokens,0)) tk, sum(estimated_cost_usd) c
      from public.ai_usage_logs group by 1) x),
  'errors', (select coalesce(jsonb_agg(jsonb_build_object('error_code', coalesce(error_code,'unknown'), 'count', n, 'last', l) order by n desc), '[]') from
     (select error_code, count(*) n, max(created_at) l from public.ai_usage_logs where status <> 'success' and created_at >= v_f and created_at < v_t group by 1) x),
  'settings', (select to_jsonb(s) - 'data_processing_notice' from public.ai_platform_settings s limit 1),
  'models', (select coalesce(jsonb_agg(to_jsonb(m) order by m.purpose, m.priority), '[]') from public.ai_platform_models m),
  'health', (select coalesce(jsonb_agg(to_jsonb(h) order by h.component), '[]') from public.ai_service_health h),
  'schools', (select coalesce(jsonb_agg(jsonb_build_object('school_id', a.school_id, 'school_name', t.school_name, 'status', a.status, 'daily_request_limit', a.daily_request_limit,
     'monthly_token_limit', a.monthly_token_limit, 'suspended_reason', a.suspended_reason) order by t.school_name), '[]')
     from public.ai_school_settings a join public.school_tenants t on t.school_id = a.school_id),
  'conversations', (select count(*) from public.ai_conversations),
  'notes', jsonb_build_array('Usage rows are written by the acadamix-ai Edge Function for every request; nothing earlier than its first request exists.',
     'Prompts are never stored in usage logs. Conversations open only with the ai.prompts permission, redacted, and audited.')
 );
end; $$;

create or replace function public.cc_ai_logs(p_school_id text, p_status text, p_model text, p_page int)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require('ai.read');
 return jsonb_build_object('page', p_page, 'total', (select count(*) from public.ai_usage_logs l where (p_school_id is null or l.school_id = p_school_id)
   and (p_status is null or l.status = p_status) and (p_model is null or l.model = p_model)),
  'rows', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'school_id', l.school_id, 'at', l.created_at, 'provider', l.provider, 'model', l.model, 'kind', l.request_kind,
   'input_tokens', l.input_tokens, 'output_tokens', l.output_tokens, 'tool_calls', l.tool_calls, 'latency_ms', l.latency_ms, 'status', l.status, 'error_code', l.error_code,
   'cost_usd', l.estimated_cost_usd, 'conversation_id', l.conversation_id) order by l.id desc)
   from (select * from public.ai_usage_logs l where (p_school_id is null or l.school_id = p_school_id) and (p_status is null or l.status = p_status)
     and (p_model is null or l.model = p_model) order by l.id desc limit 50 offset greatest(coalesce(p_page,0),0)*50) l), '[]'));
end; $$;

create or replace function public.cc_ai_conversation(p_conversation_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; v_school text;
begin
 v := private.platform_require('ai.prompts');
 v_reason := private.platform_need_reason(p_reason);
 select school_id into v_school from public.ai_conversations where id = p_conversation_id;
 if v_school is null then raise exception 'Conversation not found'; end if;
 perform private.platform_audit(v, 'ai.conversation_viewed', 'ai_conversation', p_conversation_id::text, v_school, null, null, v_reason);
 return jsonb_build_object('school_id', v_school, 'messages', coalesce((select jsonb_agg(jsonb_build_object('role', m.role, 'at', m.created_at, 'status', m.status,
   'text', left(private.cc_redact(m.content), 4000), 'input_tokens', m.input_tokens, 'output_tokens', m.output_tokens) order by m.created_at)
   from public.ai_messages m where m.conversation_id = p_conversation_id), '[]'), 'redacted', true);
end; $$;

create or replace function public.cc_ai_update(p_kind text, p_params jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; v_prev jsonb; v_new jsonb;
begin
 v := private.platform_require('ai.manage');
 v_reason := private.platform_need_reason(p_reason);
 if p_kind = 'settings' then
  select to_jsonb(s) - 'data_processing_notice' into v_prev from public.ai_platform_settings s limit 1;
  update public.ai_platform_settings set
    service_enabled = coalesce((p_params->>'service_enabled')::boolean, service_enabled),
    max_output_tokens = coalesce((p_params->>'max_output_tokens')::int, max_output_tokens),
    default_daily_request_limit = coalesce((p_params->>'default_daily_request_limit')::int, default_daily_request_limit),
    default_monthly_token_limit = coalesce((p_params->>'default_monthly_token_limit')::bigint, default_monthly_token_limit),
    per_user_minute_limit = coalesce((p_params->>'per_user_minute_limit')::int, per_user_minute_limit),
    usage_alert_percent = coalesce((p_params->>'usage_alert_percent')::int, usage_alert_percent),
    updated_by = v.user_id, updated_at = now()
  returning to_jsonb(ai_platform_settings.*) - 'data_processing_notice' into v_new;
 elsif p_kind = 'model' then
  select to_jsonb(m) into v_prev from public.ai_platform_models m where m.id = (p_params->>'id')::uuid;
  if v_prev is null then raise exception 'Model not found'; end if;
  update public.ai_platform_models set is_enabled = coalesce((p_params->>'is_enabled')::boolean, is_enabled), priority = coalesce((p_params->>'priority')::int, priority),
    input_cost_per_mtok = coalesce((p_params->>'input_cost_per_mtok')::numeric, input_cost_per_mtok), output_cost_per_mtok = coalesce((p_params->>'output_cost_per_mtok')::numeric, output_cost_per_mtok),
    updated_by = v.user_id, updated_at = now()
  where id = (p_params->>'id')::uuid returning to_jsonb(ai_platform_models.*) into v_new;
 elsif p_kind = 'school' then
  select to_jsonb(a) - 'last_verification' into v_prev from public.ai_school_settings a where a.school_id = p_params->>'school_id';
  if v_prev is null then raise exception 'This school has no AI settings yet'; end if;
  if p_params ? 'status' and p_params->>'status' not in ('active','paused','suspended') then raise exception 'Invalid AI status'; end if;
  update public.ai_school_settings set status = coalesce(p_params->>'status', status),
    suspended_reason = case when p_params->>'status' = 'suspended' then v_reason when p_params ? 'status' then null else suspended_reason end,
    daily_request_limit = coalesce((p_params->>'daily_request_limit')::int, daily_request_limit),
    monthly_token_limit = coalesce((p_params->>'monthly_token_limit')::bigint, monthly_token_limit), updated_at = now()
  where school_id = p_params->>'school_id' returning to_jsonb(ai_school_settings.*) - 'last_verification' into v_new;
 else raise exception 'Unknown AI setting'; end if;
 perform private.platform_audit(v, 'ai.update_'||p_kind, 'ai_'||p_kind, coalesce(p_params->>'id', p_params->>'school_id', 'platform'), p_params->>'school_id', v_prev, v_new, v_reason);
 return jsonb_build_object('ok', true, 'new', v_new);
end; $$;

------------------------------------------------------------------------------
-- Payments & billing
------------------------------------------------------------------------------
create or replace function public.cc_billing_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require('billing.read');
 return jsonb_build_object(
  'plans', (select coalesce(jsonb_agg(jsonb_build_object('code', p.plan_code, 'name', p.display_name, 'description', p.description, 'price_inr', p.price_inr, 'billing_period', p.billing_period,
     'trial_days', p.trial_days, 'storage_limit_bytes', p.storage_limit_bytes, 'user_limit', p.user_limit, 'features', p.features,
     'schools', (select count(*) from public.school_tenants t where t.plan_code = p.plan_code),
     'active', (select count(*) from public.school_tenants t where t.plan_code = p.plan_code and t.plan_status = 'active')) order by p.sort_order), '[]') from public.acadamix_plan_catalog p),
  'subscriptions', (select coalesce(jsonb_agg(jsonb_build_object('school_id', t.school_id, 'school_name', t.school_name, 'plan_code', t.plan_code, 'plan_status', t.plan_status,
     'account_status', t.account_status, 'trial_ends_at', t.trial_ends_at, 'subscription_started_at', t.subscription_started_at, 'subscription_ends_at', t.subscription_ends_at,
     'price_inr', p.price_inr, 'billing_period', p.billing_period,
     'effective_status', case when t.account_status = 'suspended' then 'suspended' when t.plan_status = 'trial' and t.trial_ends_at < now() then 'expired'
        when t.plan_status = 'active' and t.subscription_ends_at < now() then 'expired' else t.plan_status end) order by t.school_name), '[]')
     from public.school_tenants t left join public.acadamix_plan_catalog p on p.plan_code = t.plan_code),
  'payments', (select coalesce(jsonb_agg(to_jsonb(x) || jsonb_build_object('school_name', (select school_name from public.school_tenants t where t.school_id = x.school_id)) order by x.created_at desc), '[]')
     from (select * from public.platform_payments order by created_at desc limit 200) x),
  'totals', (select jsonb_build_object('revenue', coalesce(sum(amount - refunded_amount) filter (where status in ('captured','partially_refunded')),0),
     'refunds', coalesce(sum(refunded_amount),0), 'failed', count(*) filter (where status = 'failed'), 'pending', count(*) filter (where status in ('created','authorized')),
     'records', count(*)) from public.platform_payments),
  'webhooks', (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'provider', w.provider, 'event_id', w.event_id, 'event_type', w.event_type, 'signature_valid', w.signature_valid,
     'status', w.status, 'error', w.error, 'received_at', w.received_at) order by w.id desc), '[]') from (select * from public.platform_payment_webhook_events order by id desc limit 50) w),
  'discounts', (select coalesce(jsonb_agg(to_jsonb(d) || jsonb_build_object('school_name', (select school_name from public.school_tenants t where t.school_id = d.school_id)) order by d.created_at desc), '[]')
     from public.platform_discounts d),
  'subscription_requests', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'token', r.request_token, 'school_id', r.school_id, 'type', r.request_type, 'plan', r.requested_plan_code,
     'extra_bytes', r.extra_bytes, 'price', r.quoted_price_inr, 'period', r.billing_period, 'status', r.status, 'created_at', r.created_at) order by r.created_at desc), '[]')
     from public.school_subscription_requests r),
  'provider', (select to_jsonb(i) from public.platform_integrations i where i.provider = 'razorpay'),
  'notes', jsonb_build_array('Payments appear only after a payment provider webhook is verified by signature. No payment is created from the browser.')
 );
end; $$;

create or replace function public.cc_billing_action(p_action text, p_params jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; v_prev jsonb; v_new jsonb; v_target text;
begin
 v := private.platform_require('billing.manage');
 v_reason := private.platform_need_reason(p_reason);
 if p_action = 'update_plan' then
  v_target := p_params->>'code';
  select to_jsonb(p) into v_prev from public.acadamix_plan_catalog p where p.plan_code = v_target;
  if v_prev is null then raise exception 'Plan not found'; end if;
  if (p_params->>'price_inr')::numeric < 0 then raise exception 'Price cannot be negative'; end if;
  update public.acadamix_plan_catalog set display_name = coalesce(nullif(p_params->>'name',''), display_name), description = coalesce(p_params->>'description', description),
    price_inr = (p_params->>'price_inr')::numeric, billing_period = coalesce(p_params->>'billing_period', billing_period), trial_days = (p_params->>'trial_days')::int,
    storage_limit_bytes = (p_params->>'storage_limit_bytes')::bigint, user_limit = (p_params->>'user_limit')::int,
    features = case when p_params ? 'features' then array(select jsonb_array_elements_text(p_params->'features')) else features end, updated_at = now()
  where plan_code = v_target returning to_jsonb(acadamix_plan_catalog.*) into v_new;
 elsif p_action = 'create_discount' then
  if not exists(select 1 from public.school_tenants where school_id = p_params->>'school_id') then raise exception 'School not found'; end if;
  insert into public.platform_discounts(school_id, kind, value, reason, valid_until, created_by)
  values (p_params->>'school_id', p_params->>'kind', (p_params->>'value')::numeric, v_reason, (p_params->>'valid_until')::date, v.user_id)
  returning to_jsonb(platform_discounts.*) into v_new;
  v_target := v_new->>'id';
 elsif p_action = 'revoke_discount' then
  v_target := p_params->>'id';
  select to_jsonb(d) into v_prev from public.platform_discounts d where d.id = v_target::uuid;
  if v_prev is null then raise exception 'Discount not found'; end if;
  update public.platform_discounts set status = 'revoked', revoked_by = v.user_id, revoked_at = now() where id = v_target::uuid returning to_jsonb(platform_discounts.*) into v_new;
 else raise exception 'Unknown billing action'; end if;
 perform private.platform_audit(v, 'billing.'||p_action, 'billing', v_target, coalesce(p_params->>'school_id', v_new->>'school_id'), v_prev, v_new, v_reason);
 return jsonb_build_object('ok', true, 'new', v_new);
end; $$;

------------------------------------------------------------------------------
-- Emails
------------------------------------------------------------------------------
create or replace function public.cc_emails_overview(p_page int default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require('emails.read');
 return jsonb_build_object(
  'totals', (select jsonb_build_object('total', count(*), 'sent', count(*) filter (where status in ('sent','delivered')), 'delivered', count(*) filter (where status = 'delivered'),
     'failed', count(*) filter (where status = 'failed'), 'bounced', count(*) filter (where status = 'bounced'), 'pending', count(*) filter (where status in ('queued','sending')),
     'skipped', count(*) filter (where status = 'skipped')) from public.platform_email_logs),
  'by_day', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'sent', s, 'failed', f) order by d), '[]') from
     (select private.cc_day(created_at) d, count(*) filter (where status in ('sent','delivered')) s, count(*) filter (where status in ('failed','bounced')) f
      from public.platform_email_logs where created_at > now() - interval '60 days' group by 1) x),
  'by_school', (select coalesce(jsonb_agg(jsonb_build_object('school_id', coalesce(school_id,'(platform)'), 'total', n) order by n desc), '[]') from
     (select school_id, count(*) n from public.platform_email_logs group by 1) x),
  'logs', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'school_id', l.school_id, 'category', l.category, 'template', l.template_code, 'recipient', private.cc_mask_email(l.recipient),
     'subject', l.subject, 'provider', l.provider, 'status', l.status, 'error', l.error, 'attempts', l.attempts, 'created_at', l.created_at, 'sent_at', l.sent_at) order by l.id desc), '[]')
     from (select * from public.platform_email_logs order by id desc limit 50 offset greatest(coalesce(p_page,0),0)*50) l),
  'templates', (select coalesce(jsonb_agg(to_jsonb(t) order by t.category, t.code), '[]') from public.platform_email_templates t),
  -- Supabase Auth sends verification and password-reset emails itself; it records when it last sent one per user.
  'auth_emails', (select jsonb_build_object(
     'verification_sent_30d', count(*) filter (where confirmation_sent_at > now() - interval '30 days'),
     'verification_pending', count(*) filter (where email_confirmed_at is null and confirmation_sent_at is not null),
     'password_reset_sent_30d', count(*) filter (where recovery_sent_at > now() - interval '30 days'),
     'email_change_sent_30d', count(*) filter (where email_change_sent_at > now() - interval '30 days'),
     'recent', (select coalesce(jsonb_agg(x order by x->>'at' desc), '[]') from (
        select jsonb_build_object('kind','verification','email', private.cc_mask_email(email),'at', confirmation_sent_at) x from auth.users where confirmation_sent_at > now() - interval '30 days'
        union all select jsonb_build_object('kind','password_reset','email', private.cc_mask_email(email),'at', recovery_sent_at) from auth.users where recovery_sent_at > now() - interval '30 days'
        union all select jsonb_build_object('kind','email_change','email', private.cc_mask_email(email),'at', email_change_sent_at) from auth.users where email_change_sent_at > now() - interval '30 days'
       ) y)) from auth.users),
  'provider', (select to_jsonb(i) from public.platform_integrations i where i.provider = 'resend'),
  'notes', jsonb_build_array('Platform emails (admin alerts, request replies) are logged here by the platform-admin function.',
     'Auth emails are sent by Supabase Auth: only the last send time per user is recorded; delivery results live in the Supabase Auth logs.')
 );
end; $$;

create or replace function public.cc_email_template_update(p_code text, p_subject text, p_body text, p_active boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; v_prev jsonb; v_new jsonb;
begin
 v := private.platform_require('emails.manage');
 v_reason := private.platform_need_reason(p_reason);
 select to_jsonb(t) into v_prev from public.platform_email_templates t where t.code = p_code;
 if v_prev is null then raise exception 'Template not found'; end if;
 if length(btrim(coalesce(p_subject,''))) < 3 or length(p_subject) > 200 then raise exception 'Subject must be 3-200 characters'; end if;
 if length(btrim(coalesce(p_body,''))) < 3 or length(p_body) > 10000 then raise exception 'Body must be 3-10000 characters'; end if;
 update public.platform_email_templates set subject = btrim(p_subject), body_text = p_body, is_active = coalesce(p_active, is_active), updated_by = v.user_id, updated_at = now()
 where code = p_code returning to_jsonb(platform_email_templates.*) into v_new;
 perform private.platform_audit(v, 'email.template_updated', 'email_template', p_code, null, v_prev, v_new, v_reason);
 return jsonb_build_object('ok', true, 'new', v_new);
end; $$;

------------------------------------------------------------------------------
-- Connectors
------------------------------------------------------------------------------
create or replace function public.cc_connectors_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins; v_wa jsonb := '[]';
begin
 v := private.platform_require('connectors.read');
 if to_regclass('public.whatsapp_connections') is not null then
  begin
   execute $q$select coalesce(jsonb_agg(jsonb_build_object('school_id', c.school_id, 'status', c.status, 'updated_at', c.updated_at)), '[]') from public.whatsapp_connections c$q$ into v_wa;
  exception when others then v_wa := jsonb_build_array(jsonb_build_object('error', sqlerrm)); end;
 end if;
 return jsonb_build_object(
  'platform', (select coalesce(jsonb_agg(to_jsonb(i) order by i.category, i.provider), '[]') from public.platform_integrations i),
  'sms', (select coalesce(jsonb_agg(jsonb_build_object('school_id', c.school_id, 'school_name', t.school_name, 'provider', 'msg91', 'status', c.status, 'detail', c.status_detail,
     'last_verified_at', c.last_verified_at, 'last_test_status', c.last_test_status, 'balance', c.balance, 'monthly_limit', c.monthly_limit, 'simulated', c.is_simulated,
     'sent_this_month', (select coalesce(sum(u.submitted + u.delivered),0) from public.sms_usage u where u.school_id = c.school_id and u.month = date_trunc('month', now())::date),
     'failed_this_month', (select coalesce(sum(u.failed),0) from public.sms_usage u where u.school_id = c.school_id and u.month = date_trunc('month', now())::date),
     'last_failure', (select max(failed_at) from public.sms_message_logs m where m.school_id = c.school_id)) order by t.school_name), '[]')
     from public.sms_connections c join public.school_tenants t on t.school_id = c.school_id),
  'whatsapp', jsonb_build_object('installed', to_regclass('public.whatsapp_connections') is not null, 'connections', v_wa),
  'gps', (select coalesce(jsonb_agg(jsonb_build_object('school_id', d.school_id, 'school_name', t.school_name, 'provider', d.provider_name, 'label', d.device_label, 'status', d.status,
     'last_seen_at', d.last_seen_at, 'mode', d.integration_mode) order by t.school_name), '[]') from public.school_bus_gps_devices d join public.school_tenants t on t.school_id = d.school_id),
  'ai', (select coalesce(jsonb_agg(jsonb_build_object('school_id', a.school_id, 'school_name', t.school_name, 'status', a.status, 'activated_at', a.activated_at) order by t.school_name), '[]')
     from public.ai_school_settings a join public.school_tenants t on t.school_id = a.school_id),
  'announcement_channels', (select coalesce(jsonb_agg(jsonb_build_object('channel', channel, 'status', status, 'count', n)), '[]') from
     (select channel, status, count(*) n from public.school_announcement_deliveries group by 1,2) x),
  'notes', jsonb_build_array('Per-school credentials (SMS, WhatsApp) stay in Vault, owned by each school. The Control Center shows status only and never reads secrets.',
     'Platform integration status is refreshed by the health check from the presence of the required Edge Function secrets (values are never read back).')
 );
end; $$;

create or replace function public.cc_connector_action(p_provider text, p_enabled boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; v_prev jsonb; v_new jsonb;
begin
 v := private.platform_require('connectors.manage');
 v_reason := private.platform_need_reason(p_reason);
 select to_jsonb(i) into v_prev from public.platform_integrations i where i.provider = p_provider;
 if v_prev is null then raise exception 'Integration not found'; end if;
 update public.platform_integrations set status = case when p_enabled then 'unknown' else 'disabled' end, detail = case when p_enabled then 'Re-enabled; next health check updates the status' else 'Disabled by administrator' end, updated_at = now()
 where provider = p_provider returning to_jsonb(platform_integrations.*) into v_new;
 perform private.platform_audit(v, case when p_enabled then 'connector.enabled' else 'connector.disabled' end, 'integration', p_provider, null, v_prev, v_new, v_reason);
 return jsonb_build_object('ok', true, 'new', v_new);
end; $$;

------------------------------------------------------------------------------
-- Requests
------------------------------------------------------------------------------
create or replace function public.cc_requests_list(p_status text, p_category text, p_search text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require('requests.read');
 return jsonb_build_object(
  'counts', (select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) n from public.platform_requests group by 1) x),
  'admins', (select coalesce(jsonb_agg(jsonb_build_object('user_id', user_id, 'name', coalesce(nullif(full_name,''), email)) order by full_name), '[]') from public.platform_admins where status = 'active'),
  'rows', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'request_no', r.request_no, 'school_id', r.school_id, 'school_name', t.school_name, 'category', r.category,
     'title', r.title, 'priority', r.priority, 'status', r.status, 'assigned_to', r.assigned_to, 'assigned_name', (select coalesce(nullif(full_name,''), email) from public.platform_admins a where a.user_id = r.assigned_to),
     'linked', r.source_table is not null, 'created_at', r.created_at, 'updated_at', r.updated_at) order by r.created_at desc)
   from public.platform_requests r left join public.school_tenants t on t.school_id = r.school_id
   where (p_status is null or p_status = '' or r.status = p_status) and (p_category is null or p_category = '' or r.category = p_category)
     and (p_search is null or p_search = '' or r.request_no ilike '%'||p_search||'%' or r.title ilike '%'||p_search||'%' or r.school_id ilike '%'||p_search||'%' or t.school_name ilike '%'||p_search||'%')), '[]'));
end; $$;

create or replace function public.cc_request_detail(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins; r public.platform_requests; v_source jsonb;
begin
 v := private.platform_require('requests.read');
 select * into r from public.platform_requests where id = p_id;
 if r.id is null then raise exception 'Request not found'; end if;
 if r.source_table = 'school_registration_change_requests' then
  select jsonb_build_object('current', s.current_registration_number, 'requested', s.requested_registration_number, 'reason', s.reason, 'status', s.status,
    'attachments', (select count(*) from jsonb_array_elements(coalesce(s.attachments,'[]'))), 'reviewer_note', s.reviewer_note) into v_source
  from public.school_registration_change_requests s where s.id = r.source_id::uuid;
 elsif r.source_table = 'school_subscription_requests' then
  select jsonb_build_object('type', s.request_type, 'plan', s.requested_plan_code, 'extra_bytes', s.extra_bytes, 'quoted_price_inr', s.quoted_price_inr,
    'billing_period', s.billing_period, 'status', s.status, 'reviewer_note', s.reviewer_note) into v_source
  from public.school_subscription_requests s where s.id = r.source_id::uuid;
 end if;
 return jsonb_build_object('request', to_jsonb(r) || jsonb_build_object('submitted_by_email', private.cc_mask_email(r.submitted_by_email)),
  'school', (select jsonb_build_object('school_id', school_id, 'school_name', school_name, 'plan_code', plan_code, 'plan_status', plan_status, 'account_status', account_status)
     from public.school_tenants where school_id = r.school_id),
  'source', v_source,
  'notes', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'body', n.body, 'author', coalesce(n.author_email, 'School'), 'created_at', n.created_at) order by n.created_at)
     from public.platform_request_notes n where n.request_id = p_id), '[]'),
  'admins', (select coalesce(jsonb_agg(jsonb_build_object('user_id', user_id, 'name', coalesce(nullif(full_name,''), email)) order by full_name), '[]') from public.platform_admins where status = 'active'));
end; $$;

create or replace function public.cc_request_action(p_id uuid, p_action text, p_params jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; r public.platform_requests; n public.platform_requests; v_body text := btrim(coalesce(p_params->>'body','')); v_status text;
begin
 v := private.platform_require('requests.manage');
 select * into r from public.platform_requests where id = p_id for update;
 if r.id is null then raise exception 'Request not found'; end if;

 if p_action in ('note','reply') then
  if length(v_body) < 1 or length(v_body) > 4000 then raise exception 'Message must be 1-4000 characters'; end if;
  insert into public.platform_request_notes(request_id, author_id, author_email, kind, body) values (p_id, v.user_id, v.email, case when p_action = 'note' then 'internal' else 'reply' end, v_body);
  update public.platform_requests set updated_at = now() where id = p_id returning * into n;
  -- A reply is also emailed to the school admin (queued; sent when an email provider is configured).
  if p_action = 'reply' and r.school_id is not null then
   insert into public.platform_email_logs(school_id, category, template_code, recipient, subject, body_text, dedupe_key)
   select r.school_id, 'request_reply', 'request_reply', t.admin_email, '[Acadamix] Update on request '||r.request_no,
     'Hello,'||E'\n\n'||'RADX has replied to your request '||r.request_no||':'||E'\n\n'||v_body||E'\n\n'||'RADX Support', 'reply:'||p_id||':'||extract(epoch from clock_timestamp())::text
   from public.school_tenants t where t.school_id = r.school_id and t.admin_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$';
  end if;
 elsif p_action = 'assign' then
  if p_params->>'admin_id' is not null and not exists(select 1 from public.platform_admins where user_id = (p_params->>'admin_id')::uuid and status = 'active') then
   raise exception 'Administrator not found'; end if;
  update public.platform_requests set assigned_to = (p_params->>'admin_id')::uuid, updated_at = now() where id = p_id returning * into n;
  insert into public.platform_request_notes(request_id, author_id, author_email, kind, body)
  values (p_id, v.user_id, v.email, 'status', 'Assigned to '||coalesce((select coalesce(nullif(full_name,''), email) from public.platform_admins where user_id = n.assigned_to), 'nobody'));
 elsif p_action = 'set_priority' then
  if p_params->>'priority' not in ('low','normal','high','urgent') then raise exception 'Invalid priority'; end if;
  update public.platform_requests set priority = p_params->>'priority', updated_at = now() where id = p_id returning * into n;
 elsif p_action = 'status' then
  v_status := p_params->>'status';
  if v_status not in ('new','under_review','approved','rejected','in_progress','resolved') then raise exception 'Invalid status'; end if;
  if r.status in ('approved','rejected','resolved') and v_status not in ('in_progress','resolved') then raise exception 'This request is closed'; end if;
  -- Linked school requests: approving/rejecting applies the real effect through the existing review functions.
  if r.source_table is not null and v_status in ('approved','rejected','under_review') then
   perform set_config('radx.platform_review', 'on', true);
   if r.source_table = 'school_registration_change_requests' then
    perform public.review_registration_change_request(r.source_id::uuid, v_status, nullif(v_body,''));
   elsif r.source_table = 'school_subscription_requests' and v_status in ('approved','rejected') then
    perform public.review_subscription_request(r.source_id::uuid, v_status, nullif(v_body,''));
   end if;
   perform set_config('radx.platform_review', 'off', true);
  end if;
  update public.platform_requests set status = v_status, updated_at = now(),
    resolved_at = case when v_status in ('approved','rejected','resolved') then now() else null end,
    resolution = case when v_status in ('approved','rejected','resolved') then coalesce(nullif(v_body,''), resolution) else resolution end
  where id = p_id returning * into n;
  insert into public.platform_request_notes(request_id, author_id, author_email, kind, body)
  values (p_id, v.user_id, v.email, 'status', 'Status changed to '||replace(v_status,'_',' ')||case when v_body <> '' then ': '||v_body else '' end);
 else raise exception 'Unknown request action'; end if;
 perform private.platform_audit(v, 'request.'||p_action, 'platform_request', r.request_no, r.school_id,
   jsonb_build_object('status', r.status, 'assigned_to', r.assigned_to, 'priority', r.priority),
   jsonb_build_object('status', n.status, 'assigned_to', n.assigned_to, 'priority', n.priority), nullif(v_body,''));
 return jsonb_build_object('ok', true, 'request', to_jsonb(n));
end; $$;

------------------------------------------------------------------------------
-- Notifications
------------------------------------------------------------------------------
create or replace function public.cc_notifications(p_category text, p_unread_only boolean, p_page int)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require('notifications.read');
 return jsonb_build_object(
  'unread', (select count(*) from public.platform_notifications n where not exists(select 1 from public.platform_notification_reads r where r.notification_id = n.id and r.admin_id = v.user_id)
     and n.created_at > now() - interval '90 days'),
  'categories', (select coalesce(jsonb_agg(distinct category), '[]') from public.platform_notifications),
  'rows', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'category', n.category, 'priority', n.priority, 'title', n.title, 'body', n.body, 'link', n.link,
     'school_id', n.school_id, 'created_at', n.created_at, 'read', exists(select 1 from public.platform_notification_reads r where r.notification_id = n.id and r.admin_id = v.user_id)) order by n.id desc)
     from (select * from public.platform_notifications n where (p_category is null or p_category = '' or n.category = p_category)
       and (not coalesce(p_unread_only,false) or not exists(select 1 from public.platform_notification_reads r where r.notification_id = n.id and r.admin_id = v.user_id))
       order by n.id desc limit 50 offset greatest(coalesce(p_page,0),0)*50) n), '[]'));
end; $$;

create or replace function public.cc_notifications_mark(p_ids bigint[], p_all boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_n int;
begin
 v := private.platform_require('notifications.read');
 insert into public.platform_notification_reads(notification_id, admin_id)
 select n.id, v.user_id from public.platform_notifications n where (coalesce(p_all,false) or n.id = any(coalesce(p_ids,'{}')))
 on conflict do nothing;
 get diagnostics v_n = row_count;
 return jsonb_build_object('marked', v_n);
end; $$;

------------------------------------------------------------------------------
-- Security center
------------------------------------------------------------------------------
create or replace function private.cc_run_security_checks()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_findings jsonb := '[]'; r record; v_broken bigint;
begin
 for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity loop
  v_findings := v_findings || jsonb_build_object('severity','critical','check','rls_disabled','title','Row Level Security is off on public.'||r.relname,
    'remediation','Enable RLS on the table and add policies, or move it out of the exposed public schema.');
 end loop;
 for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'v'
    and not coalesce(c.reloptions::text[] && array['security_invoker=true','security_invoker=on'], false) loop
  v_findings := v_findings || jsonb_build_object('severity','high','check','security_definer_view','title','View public.'||r.relname||' runs with its owner''s rights',
    'remediation','Recreate the view WITH (security_invoker = true) so RLS applies to the caller.');
 end loop;
 for r in select p.proname, pg_get_function_identity_arguments(p.oid) args from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute') loop
  v_findings := v_findings || jsonb_build_object('severity','medium','check','definer_function_anon','title','public.'||r.proname||'('||r.args||') is SECURITY DEFINER and callable without signing in',
    'remediation','Confirm the function validates its input and is meant to be public; otherwise revoke EXECUTE from anon.');
 end loop;
 for r in select id from storage.buckets where public loop
  v_findings := v_findings || jsonb_build_object('severity','low','check','public_bucket','title','Storage bucket '||r.id||' is public',
    'remediation','Public buckets serve files to anyone with the URL. Keep only non-sensitive files (such as logos) there.');
 end loop;
 for r in select c.table_name, c.column_name from information_schema.columns c where c.table_schema = 'public'
    and c.column_name ~* '(secret|password|api_key|access_token|refresh_token|private_key)' and c.column_name !~* '(hash|hint|_at$|must_change|status|reset)'
    and has_table_privilege('authenticated', format('%I.%I', c.table_schema, c.table_name), 'select') loop
  v_findings := v_findings || jsonb_build_object('severity','high','check','exposed_secret_column','title','Column public.'||r.table_name||'.'||r.column_name||' looks like a secret and the table is readable by signed-in users',
    'remediation','Move the value to Vault or a private schema, or revoke SELECT and serve it through a checked function.');
 end loop;
 for r in select a.email from public.platform_admins a where a.status = 'active' and not exists(select 1 from auth.mfa_factors f where f.user_id = a.user_id and f.status = 'verified') loop
  v_findings := v_findings || jsonb_build_object('severity','high','check','admin_without_mfa','title','Administrator '||private.cc_mask_email(r.email)||' has not enrolled MFA',
    'remediation','The account cannot use the Control Center until MFA is enrolled at next sign-in. Suspend it if it is not in use.');
 end loop;
 if (select count(*) from public.platform_admins where role_code = 'super_owner' and status = 'active') < 2 then
  v_findings := v_findings || jsonb_build_object('severity','low','check','single_super_owner','title','Only one active Super Owner',
    'remediation','Consider a second Super Owner account kept for recovery, protected by MFA.');
 end if;
 if not (select ip_allowlist_enabled from public.platform_settings where id) then
  v_findings := v_findings || jsonb_build_object('severity','low','check','ip_allowlist_off','title','Administrator IP allowlist is off',
    'remediation','Optional. Turn it on in Platform Settings if administrators work from fixed IP addresses.');
 end if;
 select count(*) into v_broken from (select l.id, l.hash, private.platform_audit_digest(l) d, l.prev_hash, lag(l.hash) over (order by l.id) prev from public.platform_audit_logs l) x
  where x.hash <> x.d or x.prev_hash is distinct from x.prev;
 if v_broken > 0 then
  v_findings := v_findings || jsonb_build_object('severity','critical','check','audit_chain','title', v_broken||' audit log rows fail hash-chain verification',
    'remediation','Audit rows were altered outside the application. Investigate database access immediately.');
 end if;
 if exists(select 1 from public.platform_security_events where kind in ('unauthorized_api','failed_logins') and created_at > now() - interval '24 hours') then
  v_findings := v_findings || jsonb_build_object('severity','medium','check','recent_auth_attacks','title','Failed sign-ins or unauthorized API calls in the last 24 hours',
    'remediation','Review the events below; consider enabling the IP allowlist.');
 end if;
 return v_findings;
end; $$;
revoke all on function private.cc_run_security_checks() from public, anon, authenticated;

create or replace function public.cc_security_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require('security.read');
 return jsonb_build_object(
  'counts', (select jsonb_build_object('open', count(*) filter (where status = 'open'), 'investigating', count(*) filter (where status = 'investigating'),
     'critical_open', count(*) filter (where status in ('open','investigating') and severity = 'critical'), 'high_open', count(*) filter (where status in ('open','investigating') and severity = 'high'),
     'last_30d', count(*) filter (where created_at > now() - interval '30 days')) from public.platform_security_events),
  'events', (select coalesce(jsonb_agg(to_jsonb(e) order by e.id desc), '[]') from (select * from public.platform_security_events order by id desc limit 200) e),
  'failed_logins', (select jsonb_build_object('last_24h', count(*) filter (where created_at > now() - interval '24 hours'), 'last_7d', count(*) filter (where created_at > now() - interval '7 days'),
     'recent', (select coalesce(jsonb_agg(jsonb_build_object('email', private.cc_mask_email(email), 'ip', ip, 'stage', stage, 'reason', reason, 'at', created_at) order by id desc), '[]')
       from (select * from public.platform_login_attempts where not success order by id desc limit 30) x))
     from public.platform_login_attempts where not success),
  'sessions', (select coalesce(jsonb_agg(jsonb_build_object('admin', private.cc_mask_email(a.email), 'role', a.role_code, 'sessions', (select count(*) from auth.sessions s where s.user_id = a.user_id),
     'last_login_at', a.last_login_at, 'last_login_ip', a.last_login_ip, 'last_seen_at', a.last_seen_at,
     'mfa', exists(select 1 from auth.mfa_factors f where f.user_id = a.user_id and f.status = 'verified'), 'status', a.status) order by a.email), '[]') from public.platform_admins a),
  'admin_activity', (select coalesce(jsonb_agg(jsonb_build_object('at', l.created_at, 'admin', l.admin_email, 'action', l.action, 'target', l.target_id, 'outcome', l.outcome) order by l.id desc), '[]')
     from (select * from public.platform_audit_logs order by id desc limit 30) l),
  'scans', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'kind', s.kind, 'started_at', s.started_at, 'finished_at', s.finished_at, 'summary', s.summary, 'findings', s.findings) order by s.id desc), '[]')
     from (select * from public.platform_security_scans order by id desc limit 5) s),
  'tenant_isolation', jsonb_build_object(
     'school_tables', (select count(*) from information_schema.columns c join pg_class k on k.relname = c.table_name join pg_namespace n on n.oid = k.relnamespace and n.nspname = 'public'
        where c.table_schema = 'public' and c.column_name = 'school_id' and k.relkind = 'r'),
     'school_tables_without_rls', (select coalesce(jsonb_agg(c.table_name), '[]') from information_schema.columns c join pg_class k on k.relname = c.table_name join pg_namespace n on n.oid = k.relnamespace and n.nspname = 'public'
        where c.table_schema = 'public' and c.column_name = 'school_id' and k.relkind = 'r' and not k.relrowsecurity))
 );
end; $$;

create or replace function public.cc_security_scan()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_findings jsonb; v_id bigint; r jsonb;
begin
 v := private.platform_require('security.manage');
 v_findings := private.cc_run_security_checks();
 insert into public.platform_security_scans(kind, started_by, finished_at, findings, summary)
 values ('configuration', v.user_id, now(), v_findings, jsonb_build_object(
   'critical', (select count(*) from jsonb_array_elements(v_findings) f where f->>'severity' = 'critical'),
   'high', (select count(*) from jsonb_array_elements(v_findings) f where f->>'severity' = 'high'),
   'medium', (select count(*) from jsonb_array_elements(v_findings) f where f->>'severity' = 'medium'),
   'low', (select count(*) from jsonb_array_elements(v_findings) f where f->>'severity' = 'low'),
   'checks', jsonb_build_array('rls_disabled','security_definer_view','definer_function_anon','public_bucket','exposed_secret_column','admin_without_mfa','single_super_owner','ip_allowlist_off','audit_chain','recent_auth_attacks')))
 returning id into v_id;
 for r in select * from jsonb_array_elements(v_findings) loop
  if r->>'severity' in ('critical','high') then
   insert into public.platform_security_events(kind, severity, title, detail, dedupe_key)
   values ('scan_finding', r->>'severity', r->>'title', r, 'scan:'||(r->>'check')||':'||md5(r->>'title'))
   on conflict (dedupe_key) do nothing;
  end if;
 end loop;
 perform private.platform_audit(v, 'security.scan_run', 'security_scan', v_id::text, null, null, jsonb_build_object('findings', jsonb_array_length(v_findings)), null);
 return jsonb_build_object('id', v_id, 'findings', v_findings);
end; $$;

create or replace function public.cc_security_event_update(p_id bigint, p_status text, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; e public.platform_security_events; n public.platform_security_events;
begin
 v := private.platform_require('security.manage');
 if p_status not in ('open','investigating','resolved','dismissed') then raise exception 'Invalid status'; end if;
 select * into e from public.platform_security_events where id = p_id for update;
 if e.id is null then raise exception 'Event not found'; end if;
 if p_status in ('resolved','dismissed') and length(btrim(coalesce(p_note,''))) < 5 then raise exception 'Add resolution notes (5+ characters)'; end if;
 update public.platform_security_events set status = p_status, updated_at = now(), resolution_note = coalesce(nullif(btrim(p_note),''), resolution_note),
   resolved_by = case when p_status in ('resolved','dismissed') then v.user_id else null end, resolved_at = case when p_status in ('resolved','dismissed') then now() else null end
 where id = p_id returning * into n;
 perform private.platform_audit(v, 'security.event_'||p_status, 'security_event', p_id::text, e.school_id, jsonb_build_object('status', e.status), jsonb_build_object('status', n.status), p_note);
 return to_jsonb(n);
end; $$;

------------------------------------------------------------------------------
-- System health & dependencies
------------------------------------------------------------------------------
create or replace function public.cc_health_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require('health.read');
 return jsonb_build_object(
  'latest', (select coalesce(jsonb_agg(to_jsonb(h) order by h.category, h.component), '[]') from (select distinct on (component) * from public.platform_service_health order by component, checked_at desc) h),
  'history', (select coalesce(jsonb_agg(jsonb_build_object('component', component, 'status', status, 'latency_ms', latency_ms, 'checked_at', checked_at) order by checked_at), '[]')
     from public.platform_service_health where checked_at > now() - interval '48 hours'),
  'integrations', (select coalesce(jsonb_agg(to_jsonb(i) order by i.category), '[]') from public.platform_integrations i),
  'dependency_scans', (select coalesce(jsonb_agg(to_jsonb(s) order by s.id desc), '[]') from (select * from public.platform_dependency_scans order by id desc limit 6) s),
  'cron_failures_24h', (select count(*) from cron.job_run_details where status = 'failed' and start_time > now() - interval '24 hours'),
  'event_backlog', (select count(*) from public.platform_events where processed_at is null),
  'event_failures', (select count(*) from public.platform_events where processed_at is null and attempts >= 5)
 );
end; $$;

------------------------------------------------------------------------------
-- Maps
------------------------------------------------------------------------------
create or replace function public.cc_maps()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require('maps.read');
 return jsonb_build_object('schools', coalesce((select jsonb_agg(jsonb_build_object('school_id', t.school_id, 'school_name', t.school_name, 'city', t.city_town, 'state', t.state,
   'pincode', t.pincode, 'plan_code', t.plan_code, 'plan_status', t.plan_status, 'account_status', t.account_status, 'registered_at', t.created_at,
   'latitude', l.latitude, 'longitude', l.longitude, 'location_source', l.source, 'location_label', l.label) order by t.school_name)
   from public.school_tenants t left join public.platform_school_locations l on l.school_id = t.school_id), '[]'));
end; $$;

create or replace function public.cc_map_set_location(p_school_id text, p_lat numeric, p_lng numeric, p_source text, p_label text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_prev jsonb; v_new jsonb;
begin
 v := private.platform_require('maps.manage');
 if not exists(select 1 from public.school_tenants where school_id = p_school_id) then raise exception 'School not found'; end if;
 select to_jsonb(l) into v_prev from public.platform_school_locations l where l.school_id = p_school_id;
 if p_lat is null then
  delete from public.platform_school_locations where school_id = p_school_id;
 else
  insert into public.platform_school_locations as l(school_id, latitude, longitude, source, label, updated_by, updated_at)
  values (p_school_id, p_lat, p_lng, case when p_source = 'geocoded' then 'geocoded' else 'manual' end, left(p_label, 300), v.user_id, now())
  on conflict (school_id) do update set latitude = excluded.latitude, longitude = excluded.longitude, source = excluded.source, label = excluded.label, updated_by = excluded.updated_by, updated_at = now()
  returning to_jsonb(l) into v_new;
 end if;
 perform private.platform_audit(v, 'maps.location_set', 'school_location', p_school_id, p_school_id, v_prev, v_new, null);
 return jsonb_build_object('ok', true, 'new', v_new);
end; $$;

------------------------------------------------------------------------------
-- Usage & limits
------------------------------------------------------------------------------
create or replace function public.cc_usage(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins; v_from date := coalesce(p_from, (now() at time zone 'Asia/Kolkata')::date - 29); v_to date := coalesce(p_to, (now() at time zone 'Asia/Kolkata')::date);
        v_month date := date_trunc('month', now() at time zone 'Asia/Kolkata')::date; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
 v := private.platform_require('usage.read');
 return jsonb_build_object(
  'range', jsonb_build_object('from', v_from, 'to', v_to),
  'daily', (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'metric', metric, 'value', value) order by day), '[]') from public.platform_usage_daily
     where school_id = '' and day between v_from and v_to),
  'daily_by_school_totals', (select coalesce(jsonb_agg(jsonb_build_object('school_id', school_id, 'metric', metric, 'value', s)), '[]') from
     (select school_id, metric, sum(value) s from public.platform_usage_daily where school_id <> '' and day between v_from and v_to
       and metric in ('ai_requests','ai_tokens','sms_sent','whatsapp_sent','emails_sent','files_uploaded','students_admitted') group by 1,2) x),
  'monthly', (select coalesce(jsonb_agg(jsonb_build_object('month', m, 'metric', metric, 'value', s) order by m), '[]') from
     (select to_char(day, 'YYYY-MM') m, metric, sum(value) s from public.platform_usage_daily where school_id = '' and metric in ('api_requests','schools_registered','users_created')
       group by 1,2 union all select to_char(day, 'YYYY-MM'), metric, sum(value) from public.platform_usage_daily where school_id <> ''
       and metric in ('ai_requests','ai_tokens','sms_sent','whatsapp_sent','emails_sent','files_uploaded') group by 1,2) x),
  'schools', (select coalesce(jsonb_agg(jsonb_build_object('school_id', t.school_id, 'school_name', t.school_name, 'plan_code', t.plan_code,
     'limits', private.cc_school_limit(t.school_id),
     'current', jsonb_build_object(
       'students', (select count(*) from public.school_people p where p.school_id = t.school_id and p.record_type = 'Student'),
       'users', (select count(*) from public.school_user_roles r where r.school_id = t.school_id) + case when t.admin_user_id is null then 0 else 1 end,
       'storage_bytes', private.cc_school_storage(t.school_id),
       'ai_requests_today', (select count(*) from public.ai_usage_logs a where a.school_id = t.school_id and a.created_at >= private.cc_from(v_today)),
       'ai_tokens_month', (select coalesce(sum(coalesce(input_tokens,0)+coalesce(output_tokens,0)),0) from public.ai_usage_logs a where a.school_id = t.school_id and a.created_at >= private.cc_from(v_month)),
       'sms_month', (select coalesce(sum(u.submitted + u.delivered),0) from public.sms_usage u where u.school_id = t.school_id and u.month = v_month),
       'emails_month', (select count(*) from public.platform_email_logs e where e.school_id = t.school_id and e.created_at >= private.cc_from(v_month) and e.status in ('sent','delivered'))))
     order by t.school_name), '[]') from public.school_tenants t),
  'plans', (select coalesce(jsonb_agg(jsonb_build_object('code', plan_code, 'storage_limit_bytes', storage_limit_bytes, 'user_limit', user_limit) order by sort_order), '[]') from public.acadamix_plan_catalog),
  'thresholds', (select thresholds from public.platform_settings where id),
  'tracking_since', (select min(day) from public.platform_usage_daily),
  'database', jsonb_build_object('size_bytes', pg_database_size(current_database()))
 );
end; $$;

------------------------------------------------------------------------------
-- System logs & audit
------------------------------------------------------------------------------
create or replace function public.cc_logs(p_source text, p_search text, p_from timestamptz, p_to timestamptz, p_page int)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins; v_from timestamptz := coalesce(p_from, now() - interval '7 days'); v_to timestamptz := coalesce(p_to, now()); v_rows jsonb;
        v_src text := coalesce(nullif(p_source,''), 'all'); v_q text := nullif(btrim(coalesce(p_search,'')), '');
begin
 v := private.platform_require(case when v_src = 'audit' then 'audit.read' else 'logs.read' end);
 if v_src = 'audit' or (v_src = 'all' and not private.platform_has_perm(v.role_code, 'audit.read')) then null; end if;
 with l as (
  select 'audit' src, created_at at_, action || coalesce(' '||target_type||':'||target_id, '') msg, outcome lvl, jsonb_build_object('admin', admin_email, 'reason', reason, 'school_id', school_id, 'ip', ip) meta
    from public.platform_audit_logs where v_src in ('all','audit') and private.platform_has_perm(v.role_code, 'audit.read') and created_at between v_from and v_to
  union all select 'auth', created_at, case when success then 'Sign-in step passed: ' else 'Sign-in failed: ' end || stage || coalesce(' ('||reason||')',''), case when success then 'info' else 'warn' end,
    jsonb_build_object('email', private.cc_mask_email(email), 'ip', ip) from public.platform_login_attempts where v_src in ('all','auth') and created_at between v_from and v_to
  union all select 'event', occurred_at, event_type, 'info', jsonb_build_object('school_id', school_id, 'source', source, 'payload', payload)
    from public.platform_events where v_src in ('all','event') and occurred_at between v_from and v_to and event_type not in ('ai.request.completed','file.uploaded','student.admitted')
  union all select 'security', created_at, title, severity, jsonb_build_object('kind', kind, 'status', status, 'ip', ip) from public.platform_security_events where v_src in ('all','security') and created_at between v_from and v_to
  union all select 'api', created_at, action, case when status >= 500 then 'error' when status >= 400 then 'warn' else 'info' end, jsonb_build_object('status', status, 'ms', duration_ms, 'error', error_code, 'ip', ip)
    from public.platform_api_requests where v_src in ('all','api') and created_at between v_from and v_to
  union all select 'ai', created_at, coalesce(request_kind,'request')||' '||coalesce(model,'')||' '||status, case when status = 'success' then 'info' else 'error' end,
    jsonb_build_object('school_id', school_id, 'error', error_code, 'ms', latency_ms) from public.ai_usage_logs where v_src in ('all','ai') and created_at between v_from and v_to
  union all select 'payment', received_at, coalesce(event_type,'webhook')||' '||status, case when status in ('failed','rejected') then 'error' else 'info' end,
    jsonb_build_object('provider', provider, 'signature_valid', signature_valid, 'error', error) from public.platform_payment_webhook_events where v_src in ('all','payment') and received_at between v_from and v_to
  union all select 'email', created_at, category||' '||status, case when status in ('failed','bounced') then 'error' else 'info' end,
    jsonb_build_object('school_id', school_id, 'error', error, 'to', private.cc_mask_email(recipient)) from public.platform_email_logs where v_src in ('all','email') and created_at between v_from and v_to
  union all select 'connector', failed_at, 'SMS failed: '||coalesce(failure_reason,''), 'error', jsonb_build_object('school_id', school_id, 'code', failure_code)
    from public.sms_message_logs where v_src in ('all','connector') and failed_at between v_from and v_to
  union all select 'school', created_at, action, coalesce(result,'info'), jsonb_build_object('school_id', school_id, 'module', module)
    from public.school_audit_logs where v_src in ('all','school') and created_at between v_from and v_to
  union all select 'deployment', checked_at, component||' '||status, case when status = 'ok' then 'info' when status in ('down') then 'error' else 'warn' end, detail
    from public.platform_service_health where v_src in ('all','deployment') and checked_at between v_from and v_to and (category = 'deployment' or status <> 'ok')
 )
 select coalesce(jsonb_agg(jsonb_build_object('source', src, 'at', at_, 'message', msg, 'level', lvl, 'meta', meta) order by at_ desc), '[]') into v_rows
 from (select * from l where v_q is null or msg ilike '%'||v_q||'%' or meta::text ilike '%'||v_q||'%' order by at_ desc limit 100 offset greatest(coalesce(p_page,0),0)*100) x;
 return jsonb_build_object('rows', v_rows, 'page', p_page, 'from', v_from, 'to', v_to);
end; $$;

create or replace function public.cc_audit_verify()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins; v_total bigint; v_bad jsonb;
begin
 v := private.platform_require('audit.read');
 select count(*) into v_total from public.platform_audit_logs;
 select coalesce(jsonb_agg(x.id), '[]') into v_bad from (select l.id, l.hash, private.platform_audit_digest(l) d, l.prev_hash, lag(l.hash) over (order by l.id) prev
   from public.platform_audit_logs l) x where x.hash <> x.d or x.prev_hash is distinct from x.prev;
 return jsonb_build_object('rows', v_total, 'broken', v_bad, 'ok', jsonb_array_length(v_bad) = 0, 'checked_at', now());
end; $$;

------------------------------------------------------------------------------
-- Platform settings, administrators, roles
------------------------------------------------------------------------------
create or replace function public.cc_settings_get()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require('settings.read');
 return jsonb_build_object('settings', (select to_jsonb(s) from public.platform_settings s where s.id),
  'admins', case when private.platform_has_perm(v.role_code, 'admins.manage') or private.platform_has_perm(v.role_code, 'security.read') then
     (select coalesce(jsonb_agg(jsonb_build_object('user_id', a.user_id, 'email', a.email, 'full_name', a.full_name, 'role', a.role_code, 'status', a.status,
       'must_change_password', a.must_change_password, 'mfa', exists(select 1 from auth.mfa_factors f where f.user_id = a.user_id and f.status = 'verified'),
       'created_at', a.created_at, 'last_login_at', a.last_login_at, 'last_seen_at', a.last_seen_at) order by a.created_at), '[]') from public.platform_admins a) else '[]'::jsonb end,
  'roles', (select coalesce(jsonb_agg(jsonb_build_object('code', r.code, 'name', r.name, 'description', r.description, 'is_system', r.is_system,
     'permissions', case when r.code = 'super_owner' then (select jsonb_agg(code) from public.platform_permissions) else
       (select coalesce(jsonb_agg(permission_code), '[]') from public.platform_role_permissions p where p.role_code = r.code) end,
     'members', (select count(*) from public.platform_admins a where a.role_code = r.code)) order by r.rank), '[]') from public.platform_roles r),
  'permissions', (select coalesce(jsonb_agg(to_jsonb(p) order by p.module, p.code), '[]') from public.platform_permissions p),
  'can_manage', private.platform_has_perm(v.role_code, 'settings.manage'),
  'can_manage_admins', private.platform_has_perm(v.role_code, 'admins.manage'),
  'is_super_owner', v.role_code = 'super_owner');
end; $$;

create or replace function public.cc_settings_update(p_params jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; v_prev jsonb; v_new jsonb;
        v_critical text[] := array['ip_allowlist_enabled','ip_allowlist','session_idle_minutes','session_max_hours','login_max_attempts','lockout_minutes','maintenance_mode','maintenance_message'];
        k text;
begin
 v := private.platform_require('settings.manage');
 v_reason := private.platform_need_reason(p_reason);
 for k in select jsonb_object_keys(p_params) loop
  if k = any(v_critical) and v.role_code <> 'super_owner' then raise exception 'forbidden:Only the Super Owner can change %', k using errcode = '42501'; end if;
 end loop;
 if p_params ? 'ip_allowlist' and coalesce((p_params->>'ip_allowlist_enabled')::boolean, (select ip_allowlist_enabled from public.platform_settings where id))
    and jsonb_array_length(p_params->'ip_allowlist') = 0 then raise exception 'Add at least one IP address before enabling the allowlist'; end if;
 select to_jsonb(s) into v_prev from public.platform_settings s where s.id;
 update public.platform_settings set
  platform_name = coalesce(nullif(btrim(p_params->>'platform_name'),''), platform_name),
  organisation_name = coalesce(nullif(btrim(p_params->>'organisation_name'),''), organisation_name),
  support_email = case when p_params ? 'support_email' then nullif(btrim(p_params->>'support_email'),'') else support_email end,
  brand_color = coalesce(p_params->>'brand_color', brand_color),
  logo_url = case when p_params ? 'logo_url' then nullif(btrim(p_params->>'logo_url'),'') else logo_url end,
  maintenance_mode = coalesce((p_params->>'maintenance_mode')::boolean, maintenance_mode),
  maintenance_message = coalesce(p_params->>'maintenance_message', maintenance_message),
  session_idle_minutes = coalesce((p_params->>'session_idle_minutes')::int, session_idle_minutes),
  session_max_hours = coalesce((p_params->>'session_max_hours')::int, session_max_hours),
  login_max_attempts = coalesce((p_params->>'login_max_attempts')::int, login_max_attempts),
  lockout_minutes = coalesce((p_params->>'lockout_minutes')::int, lockout_minutes),
  ip_allowlist_enabled = coalesce((p_params->>'ip_allowlist_enabled')::boolean, ip_allowlist_enabled),
  ip_allowlist = case when p_params ? 'ip_allowlist' then array(select btrim(x) from jsonb_array_elements_text(p_params->'ip_allowlist') x where btrim(x) <> '') else ip_allowlist end,
  notify_email_enabled = coalesce((p_params->>'notify_email_enabled')::boolean, notify_email_enabled),
  notify_email_to = case when p_params ? 'notify_email_to' then array(select lower(btrim(x)) from jsonb_array_elements_text(p_params->'notify_email_to') x where btrim(x) ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$') else notify_email_to end,
  notify_min_priority = coalesce(p_params->>'notify_min_priority', notify_min_priority),
  thresholds = case when p_params ? 'thresholds' then thresholds || (p_params->'thresholds') else thresholds end,
  updated_by = v.user_id, updated_at = now()
 where id returning to_jsonb(platform_settings.*) into v_new;
 perform private.platform_audit(v, 'settings.updated', 'platform_settings', 'platform', null, v_prev, v_new, v_reason);
 return jsonb_build_object('ok', true, 'settings', v_new);
end; $$;

-- Called by the Edge Function after it created the auth user (admins.manage only).
create or replace function public.cc_admin_register(p_user_id uuid, p_email text, p_full_name text, p_role text, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; n public.platform_admins;
begin
 v := private.platform_require('admins.manage');
 v_reason := private.platform_need_reason(p_reason);
 if not exists(select 1 from public.platform_roles where code = p_role) then raise exception 'Unknown role'; end if;
 insert into public.platform_admins(user_id, email, full_name, role_code, status, must_change_password, created_by)
 values (p_user_id, lower(btrim(p_email)), left(btrim(coalesce(p_full_name,'')),120), p_role, 'active', true, v.user_id) returning * into n;
 perform private.platform_audit(v, 'admin.created', 'platform_admin', p_user_id::text, null, null, jsonb_build_object('email', n.email, 'role', n.role_code), v_reason);
 return to_jsonb(n);
end; $$;

create or replace function public.cc_admin_update(p_user_id uuid, p_params jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; a public.platform_admins; n public.platform_admins;
begin
 v := private.platform_require('admins.manage');
 v_reason := private.platform_need_reason(p_reason);
 select * into a from public.platform_admins where user_id = p_user_id for update;
 if a.user_id is null then raise exception 'Administrator not found'; end if;
 if p_user_id = v.user_id and (p_params ? 'role' or p_params->>'status' = 'suspended') then raise exception 'You cannot change your own role or suspend yourself'; end if;
 if p_params ? 'role' and not exists(select 1 from public.platform_roles where code = p_params->>'role') then raise exception 'Unknown role'; end if;
 if a.role_code = 'super_owner' and ((p_params ? 'role' and p_params->>'role' <> 'super_owner') or p_params->>'status' = 'suspended')
    and (select count(*) from public.platform_admins where role_code = 'super_owner' and status = 'active') <= 1 then
  raise exception 'The last active Super Owner cannot be demoted or suspended'; end if;
 if p_params ? 'status' and p_params->>'status' not in ('active','suspended') then raise exception 'Invalid status'; end if;
 update public.platform_admins set role_code = coalesce(p_params->>'role', role_code), status = coalesce(p_params->>'status', status),
   full_name = coalesce(nullif(btrim(p_params->>'full_name'),''), full_name),
   must_change_password = coalesce((p_params->>'must_change_password')::boolean, must_change_password)
 where user_id = p_user_id returning * into n;
 perform private.platform_audit(v, 'admin.updated', 'platform_admin', p_user_id::text, null,
   jsonb_build_object('role', a.role_code, 'status', a.status, 'full_name', a.full_name), jsonb_build_object('role', n.role_code, 'status', n.status, 'full_name', n.full_name), v_reason);
 return to_jsonb(n);
end; $$;

create or replace function public.cc_role_permissions_set(p_role text, p_permissions text[], p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; v_prev jsonb; v_new jsonb;
begin
 v := private.platform_require('admins.manage');
 if v.role_code <> 'super_owner' then raise exception 'forbidden:Only the Super Owner can change role permissions' using errcode = '42501'; end if;
 v_reason := private.platform_need_reason(p_reason);
 if p_role = 'super_owner' then raise exception 'The Super Owner role always holds every permission'; end if;
 if not exists(select 1 from public.platform_roles where code = p_role) then raise exception 'Unknown role'; end if;
 if exists(select 1 from unnest(p_permissions) p where not exists(select 1 from public.platform_permissions x where x.code = p)) then raise exception 'Unknown permission'; end if;
 if 'admins.manage' = any(p_permissions) then raise exception 'Administrator management stays with the Super Owner'; end if;
 select coalesce(jsonb_agg(permission_code order by permission_code), '[]') into v_prev from public.platform_role_permissions where role_code = p_role;
 delete from public.platform_role_permissions where role_code = p_role and permission_code <> all(p_permissions);
 insert into public.platform_role_permissions(role_code, permission_code) select p_role, p from unnest(p_permissions) p on conflict do nothing;
 select coalesce(jsonb_agg(permission_code order by permission_code), '[]') into v_new from public.platform_role_permissions where role_code = p_role;
 perform private.platform_audit(v, 'role.permissions_changed', 'platform_role', p_role, null, v_prev, v_new, v_reason);
 return jsonb_build_object('ok', true, 'permissions', v_new);
end; $$;

-- Clears the "must change password" flag after the Edge Function changed the password (self only).
create or replace function public.cc_password_changed()
returns void language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require(null, true);
 update public.platform_admins set must_change_password = false where user_id = v.user_id;
 perform private.platform_audit(v, 'admin.password_changed', 'platform_admin', v.user_id::text, null, null, null, null);
end; $$;

-- Generic audit entry for actions carried out inside the Edge Function (auth admin API calls, health runs).
create or replace function public.cc_audit_external(p_action text, p_target_type text, p_target_id text, p_new jsonb, p_reason text, p_outcome text)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require(null, true);
 if p_action !~ '^(admin|health|deps|maps|security|email)\.[a-z_]+$' then raise exception 'Invalid audit action'; end if;
 perform private.platform_audit(v, p_action, p_target_type, p_target_id, null, null, p_new, p_reason, coalesce(p_outcome,'success'));
end; $$;

------------------------------------------------------------------------------
-- Grants: Control Center RPCs are callable by signed-in users, but platform_require rejects everyone except
-- MFA-verified platform admins calling through the gateway.
------------------------------------------------------------------------------
do $$ declare f record; begin
 for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'cc\_%' loop
  execute format('revoke all on function %s from public, anon', f.sig);
  execute format('grant execute on function %s to authenticated', f.sig);
 end loop;
 for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname like 'cc\_%' loop
  execute format('revoke all on function %s from public, anon, authenticated', f.sig);
 end loop;
end $$;
