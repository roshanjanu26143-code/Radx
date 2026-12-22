-- Campus Safety AI (2/2): checks, detection pipeline, alerts, incidents, gateway and RADX functions.
-- Needs 20261224090000_campus_safety_core.

------------------------------------------------------------------------------
-- 0. Subscription engine: same functions as 20261223090100 with two additions
--    * an add-on or a RADX allowance now also counts when the plan itself has no row for that limit
--    * usage counts for the Campus Safety limits
------------------------------------------------------------------------------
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
   coalesce(cs.id is not null, false) or old.v is not null or pl.limit_key is not null or ad.extra is not null or ca.limit_value is not null as configured,
   case when cs.id is not null then cs.is_unlimited when old.v is not null then false else coalesce(pl.is_unlimited, false) end as unlimited,
   case when cs.id is not null then cs.limit_value when old.v is not null then old.v
        when pl.is_unlimited then null when pl.limit_key is null and ad.extra is null and ca.limit_value is null then null
        else coalesce(pl.limit_value,0) + coalesce(ad.extra,0) + coalesce(ca.limit_value,0) + case when c.limit_key = 'storage_bytes' then coalesce(t.storage_extra_bytes,0) else 0 end end as val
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
 elsif p_limit = 'safety_cameras' then select count(*) into n from public.safety_cameras where school_id = p_school_id and not is_simulated;
 elsif p_limit = 'safety_processing_hours_month' then select coalesce(ceil(sum(processing_seconds) / 3600.0),0) into n from public.safety_usage where school_id = p_school_id and day >= (private.sub_month_start() at time zone 'Asia/Kolkata')::date;
 elsif p_limit = 'safety_evidence_bytes' then select coalesce(sum(bytes),0) into n from public.safety_evidence where school_id = p_school_id and status <> 'deleted';
 else n := null; end if;
 return n;
end; $$;

------------------------------------------------------------------------------
-- 1. Plan, membership and permission checks
------------------------------------------------------------------------------
-- Campus Safety is new, so it is never open to a school in 'monitor' mode without being part of its plan.
create or replace function private.safety_plan(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare e jsonb := private.sub_entitlements(p_school_id); v_on boolean; v_block text;
begin
 select is_available into v_on from public.safety_platform_settings where id;
 v_block := private.sub_feature_block(e, 'campus_safety.monitoring');
 return jsonb_build_object('available', coalesce(v_on,false), 'plan_name', e->>'plan_name',
  'entitled', coalesce((e->'features'->>'campus_safety.monitoring')::boolean,false),
  'active', coalesce(v_on,false) and v_block is null,
  'features', (select coalesce(jsonb_object_agg(k, coalesce((e->'features'->>k)::boolean,false)),'{}') from unnest(array['campus_safety.monitoring','campus_safety.detect_movement','campus_safety.detect_incident','campus_safety.detect_security','campus_safety.reports']) k),
  'limits', (select jsonb_object_agg(k, case when coalesce((e->'limits'->k->>'unlimited')::boolean,false) then null else coalesce((e->'limits'->k->>'value')::bigint,0) end)
    from unnest(array['safety_cameras','safety_processing_hours_month','safety_evidence_bytes','safety_retention_days']) k));
end; $$;
create or replace function private.safety_refuse(p_code text, p_key text, p_message text)
returns void language plpgsql set search_path = '' as $$
begin raise exception using errcode = 'P0001', message = p_message, detail = jsonb_build_object('code', p_code, 'key', p_key)::text, hint = 'subscription'; end; $$;
create or replace function private.safety_need_plan(p_school_id text, p_feature text default 'campus_safety.monitoring')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare p jsonb := private.safety_plan(p_school_id);
begin
 if not (p->>'available')::boolean then perform private.safety_refuse('not_available','campus_safety','RADX has not released Campus Safety AI yet.'); end if;
 if not (p->>'entitled')::boolean then perform private.safety_refuse('feature_not_in_plan',p_feature,'Campus Safety AI is not included in your '||coalesce(p->>'plan_name','current')||' plan.'); end if;
 if not (p->>'active')::boolean then perform private.safety_refuse('subscription_inactive',p_feature,'Your Acadamix subscription has ended. Saved incidents can still be viewed.'); end if;
 if not coalesce((p->'features'->>p_feature)::boolean,false) then perform private.safety_refuse('feature_not_in_plan',p_feature,'This part of Campus Safety is not included in your plan.'); end if;
 return p;
end; $$;
-- Refuses when p_adding more would pass the plan limit. Null limit = unlimited.
create or replace function private.safety_need_limit(p_school_id text, p_limit text, p_adding bigint, p jsonb)
returns void language plpgsql stable security definer set search_path = '' as $$
declare v_max bigint := (p->'limits'->>p_limit)::bigint; v_used bigint;
begin
 if v_max is null then return; end if;
 v_used := coalesce(private.sub_used(p_school_id, p_limit),0);
 if v_used + p_adding > v_max then
  perform private.safety_refuse('limit_reached', p_limit, case when v_max = 0 then 'Your plan has no allowance for this yet. Ask RADX to add it.' else 'Limit reached. Your plan allows '||v_max||' and '||v_used||' are in use.' end);
 end if;
end; $$;

-- Built-in defaults. Only the Admin sees live video until the school grants it to someone.
create or replace function private.safety_default_permissions(p_role text)
returns text[] language sql immutable set search_path = '' as $$
 select case p_role
  when 'Admin' then array['view_overview','view_feeds','register_cameras','edit_locations','configure_detection','view_incidents','view_evidence','acknowledge','confirm','resolve','export_reports','manage_retention']
  when 'Principal' then array['view_overview','view_incidents','view_evidence','acknowledge','confirm','resolve','export_reports']
  when 'Assistant Principal' then array['view_incidents','view_evidence','acknowledge','resolve']
  when 'Correspondent' then array['view_overview','export_reports']
  when 'Academic Director' then array['view_overview']
  else array[]::text[] end;
$$;
create or replace function private.safety_member(p_school_id text, p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_role text; v_name text; a public.safety_access;
begin
 if p_user is null or exists (select 1 from public.school_tenants where school_id = p_school_id and account_status = 'suspended') then return null; end if;
 select 'Admin', t.admin_email into v_role, v_name from public.school_tenants t where t.school_id = p_school_id and t.admin_user_id = p_user;
 if v_role is null then
  select r.role, coalesce(p.full_name, r.email) into v_role, v_name from public.school_user_roles r
   left join public.school_people p on p.school_id = r.school_id and p.person_id = r.person_id
   where r.school_id = p_school_id and r.user_id = p_user and r.status = 'active';
 end if;
 if v_role is null then return null; end if;
 if v_role = 'Admin' then return jsonb_build_object('role','Admin','name',v_name,'permissions',to_jsonb(private.safety_default_permissions('Admin')),'camera_scope','all','camera_ids','[]'::jsonb,'incident_scope','all'); end if;
 select * into a from public.safety_access where school_id = p_school_id and (user_id = p_user or role = v_role) order by (user_id is null) limit 1;
 if a.id is null then
  return jsonb_build_object('role',v_role,'name',v_name,'permissions',to_jsonb(private.safety_default_permissions(v_role)),'camera_scope','selected','camera_ids','[]'::jsonb,
   'incident_scope',case when v_role = 'Assistant Principal' then 'assigned' else 'all' end);
 end if;
 return jsonb_build_object('role',v_role,'name',v_name,'permissions',to_jsonb(a.permissions),'camera_scope',a.camera_scope,'camera_ids',to_jsonb(a.camera_ids),'incident_scope',a.incident_scope);
end; $$;
create or replace function private.safety_can(m jsonb, p_perm text) returns boolean language sql immutable set search_path = '' as $$ select coalesce(m->'permissions' ? p_perm, false) $$;
create or replace function private.safety_can_camera(m jsonb, p_camera uuid) returns boolean language sql immutable set search_path = '' as
$$ select coalesce(m->'permissions' ? 'view_feeds' and (m->>'camera_scope' = 'all' or m->'camera_ids' ? p_camera::text), false) $$;
-- The signed-in person's rights in this school, or an error. p_perms: any one of them is enough.
create or replace function private.safety_need(p_school_id text, variadic p_perms text[])
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare m jsonb := private.safety_member(p_school_id, (select auth.uid()));
begin
 if m is null then raise exception 'You do not have access to this school' using errcode = '42501'; end if;
 if cardinality(p_perms) > 0 and not (m->'permissions' ?| p_perms) then raise exception 'Your role does not have this Campus Safety permission. Ask the school Admin.' using errcode = '42501'; end if;
 return m;
end; $$;
create or replace function private.safety_need(p_school_id text)
returns jsonb language sql stable security definer set search_path = '' as $$ select private.safety_need(p_school_id, variadic array[]::text[]); $$;
create or replace function private.safety_need_admin(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare m jsonb := private.safety_need(p_school_id);
begin if m->>'role' <> 'Admin' then raise exception 'Only the school Admin can do this' using errcode = '42501'; end if; return m; end; $$;

create or replace function private.safety_write_log(p_school text, p_action text, p_incident uuid, p_camera uuid, m jsonb, p_from text, p_to text, p_note text, p_details jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
 insert into public.safety_log(school_id, incident_id, camera_id, actor_id, actor_name, actor_role, action, from_status, to_status, note, details)
 values (p_school, p_incident, p_camera, case when m is null then null else (select auth.uid()) end, coalesce(m->>'name','Acadamix'), m->>'role', p_action, p_from, p_to, nullif(left(btrim(coalesce(p_note,'')),2000),''), coalesce(p_details,'{}'::jsonb));
$$;
-- Set-up changes go to the safety history and to the school's normal Audit Log.
create or replace function private.safety_audit(p_school text, p_action text, p_type text, p_id text, m jsonb, p_details jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
 perform private.safety_write_log(p_school, p_action, null, case when p_type = 'camera' then p_id::uuid end, m, null, null, null, p_details);
 perform private.write_audit(p_school, 'safety.'||p_action, 'Campus Safety', 'safety_'||p_type, p_id, p_details);
end; $$;

create or replace function private.safety_settings(p_school_id text)
returns public.safety_school_settings language plpgsql security definer set search_path = '' as $$
declare s public.safety_school_settings;
begin
 select * into s from public.safety_school_settings where school_id = p_school_id;
 if s.school_id is null then
  insert into public.safety_school_settings(school_id) values (p_school_id) on conflict do nothing;
  select * into s from public.safety_school_settings where school_id = p_school_id;
 end if;
 if not exists (select 1 from public.safety_groups where school_id = p_school_id) then
  insert into public.safety_groups(school_id, name, roles, priorities, channels, is_escalation) values
   (p_school_id,'All staff','{Admin,Principal,"Assistant Principal",Correspondent,"Academic Director",Teacher,Staff,Cashier-Staff,Accountant-Staff}','{critical,high}','{in_app,push}',false),
   (p_school_id,'Safety leaders','{Admin,Principal,"Assistant Principal"}','{critical}','{in_app,push,sms,email}',true),
   (p_school_id,'Technical team','{Admin}','{informational}','{in_app,push}',false)
  on conflict do nothing;
 end if;
 return s;
end; $$;

------------------------------------------------------------------------------
-- 2. Location: always read from the school's saved School Design
------------------------------------------------------------------------------
create or replace function private.safety_locate(p_school_id text, p_camera_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare l public.safety_camera_locations; d jsonb; b jsonb; f jsonb; r jsonb; v_state text := 'ok'; v_place text;
begin
 select * into l from public.safety_camera_locations where school_id = p_school_id and camera_id = p_camera_id;
 if l.camera_id is null then return jsonb_build_object('state','missing'); end if;
 select design into d from public.school_design_projects where school_id = p_school_id;
 if l.building_id is not null then
  select x into b from jsonb_array_elements(coalesce(d->'buildings','[]')) x where x->>'id' = l.building_id;
  select x into f from jsonb_array_elements(coalesce(b->'floors','[]')) x where x->>'id' = l.floor_id;
  if b is null or f is null then v_state := 'outdated';
  elsif abs(l.x - (b->>'x')::numeric) > (b->>'width')::numeric/2 + 1 or abs(l.z - (b->>'z')::numeric) > (b->>'depth')::numeric/2 + 1 then v_state := 'outdated'; end if;
  if l.room_id is not null then
   select x into r from jsonb_array_elements(coalesce(d->'rooms','[]')) x where x->>'id' = l.room_id and x->>'floorId' = l.floor_id;
   if r is null or abs(l.x - (r->>'x')::numeric) > (r->>'width')::numeric/2 + 1 or abs(l.z - (r->>'z')::numeric) > (r->>'depth')::numeric/2 + 1 then v_state := 'outdated'; end if;
  end if;
 elsif d is null then v_state := 'outdated'; end if;
 v_place := coalesce(nullif(l.place_label,''), nullif(btrim(concat_ws(' ', r->>'name', r->>'number')),''),
  case l.place when 'corridor' then 'Corridor' when 'staircase' then 'Staircase' when 'entrance' then 'Entrance' when 'outdoor' then 'Outdoor area' else null end);
 return jsonb_build_object('state', v_state, 'building_id', l.building_id, 'building_name', b->>'name', 'floor_id', l.floor_id, 'level', coalesce((f->>'level')::int, l.level),
  'floor_name', coalesce(f->>'name', case when l.building_id is null then 'Campus grounds' end), 'room_id', case when r is null then null else l.room_id end, 'place_name', v_place, 'place', l.place, 'place_label', l.place_label,
  'x', l.x, 'z', l.z, 'mount_height', l.mount_height, 'rotation', l.rotation, 'fov', l.fov, 'range_m', l.range_m);
end; $$;
create or replace function private.safety_place_text(l jsonb) returns text language sql immutable set search_path = '' as $$
 select case when l is null or l->>'state' = 'missing' then 'Location not set in School Design' else coalesce(nullif(concat_ws(' – ', l->>'building_name', nullif(concat_ws(' ', l->>'floor_name', l->>'place_name'),'')),''),'Location not set in School Design') end;
$$;
-- Toilets, changing rooms and similar private spaces can never hold a camera.
create or replace function private.safety_private_place(p text) returns boolean language sql immutable set search_path = '' as $$
 select coalesce(p,'') ~* '(toilet|wash\s*-?room|rest\s*-?room|bath\s*-?room|lavator|urinal|\mw\.?c\.?\M|locker\s*room|chang(e|ing)\s*-?(room|area)|dressing|sick\s*bay|medical\s*(room|exam)|nursing\s*room|shower|dormitor|hostel\s*room|கழிப்பறை|शौचालय)';
$$;

------------------------------------------------------------------------------
-- 3. Notifications
------------------------------------------------------------------------------
create or replace function private.safety_wake_worker()
returns void language plpgsql security definer set search_path = '' as $$
begin
 perform net.http_post(url := 'https://rofbsjdsxqwbccnoyvyp.supabase.co/functions/v1/safety-worker',
  headers := jsonb_build_object('Content-Type','application/json','x-safety-worker-secret',(select decrypted_secret from vault.decrypted_secrets where name = 'safety_worker_secret')),
  body := '{"source":"db"}'::jsonb, timeout_milliseconds := 25000);
exception when others then raise warning 'safety worker call failed: %', sqlerrm;   -- the every-minute job sends it anyway
end; $$;

-- Who hears about this incident at this stage, on which channels.
create or replace function private.safety_recipients(p_school_id text, p_priority text, p_stage integer, p_group uuid)
returns table(rkey text, user_id uuid, person_id text, name text, role text, phone text, email text, channels text[])
language sql stable security definer set search_path = '' as $$
 with g as (select * from public.safety_groups where school_id = p_school_id and is_active
    and case when p_stage > 0 then is_escalation when p_group is not null then id = p_group or (is_escalation and p_priority = 'critical') else p_priority = any(priorities) end),
 off as (select inactive_statuses s from public.subscription_settings where id),
 people as (
  select t.admin_user_id uid, null::text pid, 'School Admin' nm, 'Admin' rl, null::text ph, t.admin_email em from public.school_tenants t where t.school_id = p_school_id
  union all
  select r.user_id, r.person_id, coalesce(p.full_name, r.email), r.role, p.details->>'phone', r.email from public.school_user_roles r
   left join public.school_people p on p.school_id = r.school_id and p.person_id = r.person_id where r.school_id = p_school_id and r.status = 'active'
  union all   -- staff without a login can still be reached by phone or email
  select null, p.person_id, p.full_name, p.record_type, p.details->>'phone', p.details->>'email' from public.school_people p
   where p.school_id = p_school_id and p.record_type in ('Teacher','Staff','Driver & Cleaner') and not (lower(btrim(coalesce(p.details->>'status',''))) = any(select unnest(s) from off))
    and not exists (select 1 from public.school_user_roles r where r.school_id = p.school_id and r.person_id = p.person_id and r.status = 'active'))
 select coalesce(uid::text, 'p:'||pid), uid, pid, nm, rl, ph, em, array_agg(distinct c)
 from people join g on rl = any(g.roles) or uid = any(g.user_ids) cross join lateral unnest(g.channels) c
 group by uid, pid, nm, rl, ph, em;
$$;

create or replace function private.safety_notify(p_incident uuid, p_stage integer, p_group uuid default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare i public.safety_incidents; r record; c text; v_id uuid; n integer := 0; v_status text; v_reason text; v_ref text; v_sms uuid; v_text text; v_sms_on boolean := false; v_queued boolean := false;
begin
 select * into i from public.safety_incidents where id = p_incident;
 v_text := i.title||' at '||concat_ws(' – ', i.building_name, nullif(concat_ws(' ', i.floor_name, i.place_name),''), nullif(i.camera_code,''))||', '||to_char(i.detected_at at time zone 'Asia/Kolkata','HH12:MI AM');
 if to_regprocedure('private.sms_automation_on(text,text)') is not null then execute 'select private.sms_automation_on($1,$2)' into v_sms_on using i.school_id, 'general.safety_alert'; end if;
 for r in select * from private.safety_recipients(i.school_id, i.priority, p_stage, p_group) loop
  insert into public.safety_notifications(school_id, incident_id, stage, user_id, person_id, recipient_key, recipient_name, role)
   values (i.school_id, i.id, p_stage, r.user_id, r.person_id, r.rkey, r.name, r.role) on conflict do nothing returning id into v_id;
  if v_id is null then continue; end if;
  n := n + 1;
  foreach c in array r.channels loop
   v_status := 'not_sent'; v_reason := null; v_ref := null;
   if c in ('in_app','push') and r.user_id is null then v_reason := 'This person has no Acadamix login';
   elsif c in ('in_app','push') and r.role = 'Teacher' then v_reason := 'Teachers do not sign in to Acadamix';
   elsif c = 'in_app' then v_status := 'sent';
   elsif i.is_simulated then v_reason := 'Simulation: nothing is sent outside Acadamix';
   elsif c = 'push' then
    if exists (select 1 from public.safety_push_subscriptions s where s.school_id = i.school_id and s.user_id = r.user_id) then v_status := 'queued'; else v_reason := 'This person has not turned on browser notifications'; end if;
   elsif c = 'sms' then
    if not coalesce(v_sms_on,false) then v_reason := 'SMS is not set up for safety alerts';
    elsif nullif(btrim(coalesce(r.phone,'')),'') is null then v_reason := 'No phone number on record';
    else
     v_sms := null;
     begin
     execute 'select private.sms_enqueue($1,$2,$3,$4,$5,$6,$7,$8)' into v_sms using i.school_id, 'general.safety_alert', 'safety:'||v_id, r.phone, r.name,
       jsonb_build_object('notice_title', i.title, 'custom_text', v_text, 'school_name', (select school_name from public.school_tenants where school_id = i.school_id)), 'safety_incident', i.id::text;
     exception when others then raise warning 'safety sms: %', sqlerrm; end;   -- a text message problem must not stop the alert
     if v_sms is null then v_reason := 'SMS could not be queued'; else v_status := 'queued'; v_ref := 'sms:'||v_sms; end if;
    end if;
   elsif c = 'whatsapp' then v_reason := 'WhatsApp Business is not connected for safety alerts';
   elsif c = 'email' then
    if coalesce(r.email,'') !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then v_reason := 'No email address on record'; else v_status := 'queued'; end if;
   end if;
   insert into public.safety_deliveries(school_id, notification_id, channel, address, status, reason, provider_ref)
    values (i.school_id, v_id, c, case c when 'sms' then r.phone when 'whatsapp' then r.phone when 'email' then r.email end, v_status, v_reason, v_ref);
   -- the SMS module refuses some messages at once (opt-out, plan, template)
   if v_ref is not null then
    update public.safety_deliveries d set status = 'failed', reason = coalesce(m.failure_reason,'Refused by the SMS module') from public.sms_message_logs m where d.provider_ref = v_ref and m.id = v_sms and m.status in ('cancelled','failed');
   end if;
   v_queued := v_queued or (v_status = 'queued' and c in ('push','email'));
  end loop;
 end loop;
 if v_queued then perform private.safety_wake_worker(); end if;
 return n;
end; $$;

-- SMS provider results flow back into the delivery record.
create or replace function private.safety_on_sms_status()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if new.status is distinct from old.status then
  update public.safety_deliveries set updated_at = now(), reason = case when new.status in ('failed','cancelled') then coalesce(new.failure_reason,'Not delivered') else null end,
   status = case when new.status = 'delivered' then 'delivered' when new.status in ('failed','cancelled') then 'failed' when new.status in ('submitted','sent') then 'sent' else status end
  where provider_ref = 'sms:'||new.id;
 end if;
 return null;
end; $$;
do $$ begin
 if to_regclass('public.sms_message_logs') is not null then
  create or replace trigger safety_sms_status after update of status on public.sms_message_logs for each row execute function private.safety_on_sms_status();
 end if;
end $$;

------------------------------------------------------------------------------
-- 4. From a camera event to an incident
------------------------------------------------------------------------------
create or replace function private.safety_rule(p_school_id text, p_camera_id uuid, p_category text)
returns jsonb language sql stable security definer set search_path = '' as $$
 select coalesce(
  (select to_jsonb(r) - array['id','school_id','updated_by','updated_at'] || jsonb_build_object('source', case when r.camera_id is null then 'school' else 'camera' end)
    from public.safety_rules r where r.school_id = p_school_id and r.category_key = p_category and (r.camera_id = p_camera_id or r.camera_id is null) order by (r.camera_id is null) limit 1),
  (select jsonb_build_object('category_key', c.category_key, 'camera_id', null, 'is_enabled', c.default_enabled, 'priority', c.default_priority, 'min_confidence', c.default_confidence, 'persist_seconds', c.default_persist_seconds,
    'cooldown_seconds', c.default_cooldown_seconds, 'threshold', c.default_threshold, 'active_from', c.default_from, 'active_until', c.default_until, 'active_days', '[0,1,2,3,4,5,6]'::jsonb, 'group_id', null, 'source', 'default')
    from public.safety_categories c where c.category_key = p_category));
$$;
create or replace function private.safety_in_hours(r jsonb, p_at timestamptz, p_tz text)
returns boolean language plpgsql stable set search_path = '' as $$
declare t time := (p_at at time zone p_tz)::time; d int := extract(dow from p_at at time zone p_tz)::int; a time := (r->>'active_from')::time; b time := (r->>'active_until')::time;
begin
 if a is null then return r->'active_days' @> to_jsonb(d); end if;
 if a <= b then return t >= a and t < b and r->'active_days' @> to_jsonb(d); end if;
 -- a window over midnight belongs to the day it started
 return (t >= a and r->'active_days' @> to_jsonb(d)) or (t < b and r->'active_days' @> to_jsonb((d + 6) % 7));
end; $$;
create or replace function private.safety_next_no(p_school_id text)
returns text language plpgsql security definer set search_path = '' as $$
declare n int;
begin
 insert into public.safety_counters(school_id, last_incident) values (p_school_id, 1) on conflict (school_id) do update set last_incident = public.safety_counters.last_incident + 1 returning last_incident into n;
 return 'INC-'||to_char(now() at time zone 'Asia/Kolkata','YYYY')||'-'||lpad(n::text,5,'0');
end; $$;

create or replace function private.safety_create_incident(p_school text, p_kind text, c public.safety_cameras, p_gateway uuid, p_category text, p_title text, p_priority text, p_confidence numeric, p_at timestamptz, p_sim boolean, p_group uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare l jsonb; v_id uuid; s public.safety_school_settings := private.safety_settings(p_school); n int;
begin
 l := case when c.id is null then '{"state":"none"}'::jsonb else private.safety_locate(p_school, c.id) end;
 insert into public.safety_incidents(school_id, incident_no, kind, camera_id, gateway_id, camera_code, camera_name, building_id, building_name, floor_id, level, floor_name, room_id, place_name, location, location_state,
   category_key, title, priority, confidence, detected_at, last_event_at, next_escalation_at, is_simulated)
  values (p_school, private.safety_next_no(p_school), p_kind, c.id, p_gateway, coalesce(c.code,''), coalesce(c.name,''), l->>'building_id', l->>'building_name', l->>'floor_id', (l->>'level')::int, l->>'floor_name', l->>'room_id', l->>'place_name',
   l - array['state','building_id','building_name','floor_id','level','floor_name','room_id','place_name'], l->>'state', p_category, p_title, p_priority, p_confidence, p_at, p_at,
   case when p_priority = 'critical' and p_kind = 'detection' then now() + make_interval(mins => s.escalation_minutes) end, p_sim) returning id into v_id;
 perform private.safety_write_log(p_school, 'incident.created', v_id, c.id, null, null, 'new', case when p_sim then 'Simulation, not a real detection' end, jsonb_build_object('category', p_category, 'confidence', p_confidence, 'priority', p_priority));
 n := private.safety_notify(v_id, 0, p_group);
 update public.safety_incidents set status = 'awaiting_review' where id = v_id;
 perform private.safety_write_log(p_school, 'incident.staff_alerted', v_id, c.id, null, 'new', 'awaiting_review', null, jsonb_build_object('recipients', n));
 return v_id;
end; $$;

-- The only way a detection becomes an incident. The gateway applies the same rules first; the server decides again.
create or replace function private.safety_ingest(c public.safety_cameras, p_gateway uuid, e jsonb, p_sim boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare k public.safety_categories; r jsonb; s public.safety_school_settings; p jsonb; v_at timestamptz; v_conf numeric; v_persist numeric; v_out text; v_inc public.safety_incidents; v_id uuid; v_event bigint; v_uid text := e->>'uid';
begin
 select * into k from public.safety_categories where category_key = e->>'category';
 if k.category_key is null then raise exception 'Unknown detection category'; end if;
 v_at := least(coalesce((e->>'detected_at')::timestamptz, now()), now()); v_conf := least(greatest(round((e->>'confidence')::numeric,3),0),1); v_persist := greatest(coalesce((e->>'persisted_seconds')::numeric,0),0);
 if v_conf is null then raise exception 'Confidence is missing'; end if;
 if v_at < now() - interval '7 days' then raise exception 'This event is too old'; end if;
 perform pg_advisory_xact_lock(hashtextextended('radx_safety:'||c.id||':'||k.category_key, 0));
 select incident_id, outcome into v_id, v_out from public.safety_events where camera_id = c.id and event_uid = v_uid;
 if found then return jsonb_build_object('outcome','duplicate','incident_id',v_id); end if;
 s := private.safety_settings(c.school_id); r := private.safety_rule(c.school_id, c.id, k.category_key); p := private.safety_plan(c.school_id);
 v_out := case
  when not (p->>'active')::boolean or not coalesce((p->'features'->>k.feature_key)::boolean,false) then 'not_in_plan'
  when s.notice_accepted_at is null then 'module_not_activated'
  when not k.is_offered then 'not_offered'
  when not c.is_enabled or (not c.ai_enabled and not p_sim) then 'camera_off'
  when not (r->>'is_enabled')::boolean then 'rule_off'
  when v_conf < (r->>'min_confidence')::numeric then 'low_confidence'
  when v_persist < (r->>'persist_seconds')::numeric then 'too_short'
  when not private.safety_in_hours(r, v_at, s.timezone) then 'outside_hours' end;
 insert into public.safety_events(school_id, gateway_id, camera_id, event_uid, category_key, confidence, persisted_seconds, detected_at, detector, outcome, is_simulated)
  values (c.school_id, p_gateway, c.id, v_uid, k.category_key, v_conf, v_persist, v_at, left(e->>'detector',80), coalesce(v_out,'pending'), p_sim) returning id into v_event;
 insert into public.safety_usage(school_id, day, events) values (c.school_id, (now() at time zone 'Asia/Kolkata')::date, 1) on conflict (school_id, day) do update set events = public.safety_usage.events + 1;
 if v_out is not null then return jsonb_build_object('outcome', v_out); end if;
 -- same thing on the same camera within the cooldown belongs to the incident that already exists
 select * into v_inc from public.safety_incidents where camera_id = c.id and category_key = k.category_key and is_simulated = p_sim
   and last_event_at > v_at - make_interval(secs => (r->>'cooldown_seconds')::int) and detected_at <= v_at + interval '1 minute' order by last_event_at desc limit 1;
 if v_inc.id is not null then
  if v_inc.closed_at is null then
   update public.safety_incidents set last_event_at = greatest(last_event_at, v_at), event_count = event_count + 1, confidence = greatest(confidence, v_conf) where id = v_inc.id;
  end if;
  update public.safety_events set outcome = case when v_inc.closed_at is null then 'merged' else 'cooldown' end, incident_id = v_inc.id where id = v_event;
  return jsonb_build_object('outcome', case when v_inc.closed_at is null then 'merged' else 'cooldown' end, 'incident_id', v_inc.id);
 end if;
 v_id := private.safety_create_incident(c.school_id, 'detection', c, p_gateway, k.category_key, k.alert_title, r->>'priority', v_conf, v_at, p_sim, (r->>'group_id')::uuid);
 update public.safety_events set outcome = 'incident', incident_id = v_id where id = v_event;
 return jsonb_build_object('outcome','incident','incident_id',v_id,'want_evidence', s.evidence_enabled and not p_sim, 'evidence_seconds', s.evidence_seconds);
end; $$;

------------------------------------------------------------------------------
-- 5. Camera, recorder and gateway health
------------------------------------------------------------------------------
create or replace function private.safety_health_title(p text) returns text language sql immutable set search_path = '' as $$
 select case p when 'camera_offline' then 'Camera disconnected' when 'camera_credentials' then 'Camera sign-in refused' when 'camera_network' then 'Camera cannot be reached' when 'camera_stream' then 'Camera sends no picture'
  when 'recording_off' then 'Camera is not recording' when 'recorder_offline' then 'Video recorder disconnected' when 'ai_stopped' then 'AI video checks stopped' when 'gateway_offline' then 'Safety gateway is offline' else 'Camera problem' end;
$$;
create or replace function private.safety_health_open(p_school text, c public.safety_cameras, p_gateway uuid, p_code text)
returns void language plpgsql security definer set search_path = '' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('radx_safety_health:'||coalesce(c.id,p_gateway)||':'||p_code, 0));
 if exists (select 1 from public.safety_incidents where school_id = p_school and kind = 'health' and category_key = p_code and closed_at is null and camera_id is not distinct from c.id and (c.id is not null or gateway_id = p_gateway)) then return; end if;
 perform private.safety_create_incident(p_school, 'health', c, p_gateway, p_code, private.safety_health_title(p_code), 'informational', null, now(), false, null);
end; $$;
create or replace function private.safety_health_close(p_school text, p_camera uuid, p_gateway uuid, p_codes text[])
returns void language plpgsql security definer set search_path = '' as $$
declare i record;
begin
 for i in update public.safety_incidents set status = 'resolved', closed_at = now(), resolution_notes = 'Working again. Closed automatically.' where school_id = p_school and kind = 'health' and closed_at is null
   and category_key = any(p_codes) and camera_id is not distinct from p_camera and (p_camera is not null or gateway_id = p_gateway) returning id loop
  perform private.safety_write_log(p_school, 'incident.recovered', i.id, p_camera, null, null, 'resolved', 'Working again');
 end loop;
end; $$;
create or replace function private.safety_set_camera(c public.safety_cameras, p_status text, p_code text, p_recording text, p_ai text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_code text;
begin
 update public.safety_cameras set status = p_status, status_code = p_code, recording_status = coalesce(p_recording, recording_status), ai_status = p_ai,
  last_heartbeat_at = now(), last_connected_at = case when p_status = 'online' then now() else last_connected_at end where id = c.id;
 if p_status is distinct from c.status or p_code is distinct from c.status_code then
  insert into public.safety_camera_health(school_id, camera_id, status, status_code) values (c.school_id, c.id, p_status, p_code);
 end if;
 if p_status = 'online' then
  perform private.safety_health_close(c.school_id, c.id, null, array['camera_offline','camera_credentials','camera_network','camera_stream']);
 elsif p_status in ('offline','error') and c.status is distinct from p_status then
  v_code := case p_code when 'auth_failed' then 'camera_credentials' when 'unreachable' then 'camera_network' when 'no_stream' then 'camera_stream' else 'camera_offline' end;
  perform private.safety_health_open(c.school_id, c, null, v_code);
 end if;
 if p_recording = 'not_recording' and c.recording = 'external' then perform private.safety_health_open(c.school_id, c, null, 'recording_off');
 elsif p_recording = 'recording' then perform private.safety_health_close(c.school_id, c.id, null, array['recording_off']); end if;
 if p_status = 'online' and p_ai = 'unavailable' and c.ai_enabled and c.ai_status = 'running' then perform private.safety_health_open(c.school_id, c, null, 'ai_stopped');
 elsif p_ai in ('running','off') then perform private.safety_health_close(c.school_id, c.id, null, array['ai_stopped']); end if;
end; $$;

-- Every minute: escalate, notice silent gateways, tidy up.
create or replace function private.safety_tick()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare i public.safety_incidents; g public.safety_gateways; c public.safety_cameras; s public.safety_school_settings; v_stale int; n int; v_esc int := 0; v_off int := 0;
begin
 for i in select * from public.safety_incidents where next_escalation_at <= now() and closed_at is null and acknowledged_at is null for update skip locked loop
  begin
   s := private.safety_settings(i.school_id);
   if i.escalation_level >= s.max_escalations then update public.safety_incidents set next_escalation_at = null where id = i.id; continue; end if;
   update public.safety_incidents set status = 'escalated', escalation_level = i.escalation_level + 1, next_escalation_at = now() + make_interval(mins => s.escalation_minutes) where id = i.id;
   n := private.safety_notify(i.id, i.escalation_level + 1);
   perform private.safety_write_log(i.school_id, 'incident.escalated', i.id, i.camera_id, null, i.status, 'escalated', 'Nobody acknowledged this alert in time', jsonb_build_object('level', i.escalation_level + 1, 'recipients', n));
   v_esc := v_esc + 1;
  exception when others then raise warning 'safety escalation failed for %: %', i.id, sqlerrm; end;
 end loop;
 select gateway_stale_seconds into v_stale from public.safety_platform_settings where id;
 for g in select * from public.safety_gateways where status = 'online' and last_heartbeat_at < now() - make_interval(secs => v_stale) for update skip locked loop
  update public.safety_gateways set status = 'offline', updated_at = now() where id = g.id;
  perform private.safety_health_open(g.school_id, null, g.id, 'gateway_offline');
  -- one alert for the gateway, not one per camera
  for c in select cam.* from public.safety_cameras cam join public.safety_connections k on k.id = cam.connection_id where k.gateway_id = g.id and cam.is_enabled loop
   update public.safety_cameras set status = 'offline', status_code = 'gateway_offline', ai_status = case when ai_enabled then 'unavailable' else 'off' end, recording_status = 'unknown' where id = c.id;
   if c.status <> 'offline' then insert into public.safety_camera_health(school_id, camera_id, status, status_code) values (c.school_id, c.id, 'offline', 'gateway_offline'); end if;
  end loop;
  v_off := v_off + 1;
 end loop;
 delete from public.safety_view_sessions where expires_at < now() - interval '1 hour';
 delete from public.safety_live_frames f where taken_at < now() - interval '1 minute';
 update public.safety_commands set status = 'expired', finished_at = now(), payload = '{}'::jsonb where status in ('waiting','sent') and created_at < now() - interval '3 minutes';
 update public.safety_deliveries set status = 'queued' where status = 'sending' and updated_at < now() - interval '5 minutes';
 if extract(minute from now())::int = 7 then
  delete from public.safety_events where received_at < now() - interval '90 days';
  delete from public.safety_camera_health where at < now() - interval '400 days';
  -- closed incidents past the school's own retention time, once their evidence files are gone
  for i in select x.* from public.safety_incidents x join public.safety_school_settings ss on ss.school_id = x.school_id
    where x.closed_at < now() - make_interval(days => ss.incident_retention_days) and not exists (select 1 from public.safety_evidence e where e.incident_id = x.id and e.status <> 'deleted') limit 500 loop
   perform private.safety_write_log(i.school_id, 'incident.retention_removed', i.id, i.camera_id, null, i.status, null, i.incident_no||' removed by the retention setting');
   delete from public.safety_incidents where id = i.id;
  end loop;
 end if;
 return jsonb_build_object('escalated', v_esc, 'gateways_offline', v_off);
end; $$;

------------------------------------------------------------------------------
-- 6. Functions for the Acadamix screens. Each one checks the signed-in person, the school and the plan itself.
------------------------------------------------------------------------------
create or replace function public.safety_my_access(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare m jsonb := private.safety_member(p_school_id, (select auth.uid())); p jsonb; s public.safety_school_settings;
begin
 if m is null then return jsonb_build_object('available', false, 'permissions', '[]'::jsonb); end if;
 p := private.safety_plan(p_school_id);
 select * into s from public.safety_school_settings where school_id = p_school_id;
 return (p - 'limits') || (m - 'name') || jsonb_build_object('notice_accepted', s.notice_accepted_at is not null, 'simulation_enabled', coalesce(s.simulation_enabled,false),
  'limits', case when m->>'role' = 'Admin' then p->'limits' end);
end; $$;

-- The warning on every page. It carries the limited details only; the review screen has the rest.
-- Reading it is what marks the in-app alert as delivered: the person's own browser really received it.
create or replace function public.safety_active_alerts(p_school_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_member(p_school_id, (select auth.uid())); v jsonb;
begin
 if m is null then return '[]'::jsonb; end if;
 update public.safety_deliveries d set status = 'delivered', updated_at = now() from public.safety_notifications n
  where d.notification_id = n.id and n.school_id = p_school_id and n.user_id = (select auth.uid()) and d.channel = 'in_app' and d.status = 'sent' and n.created_at > now() - interval '30 days';
 select coalesce(jsonb_agg(x.j order by x.rank, x.detected_at desc), '[]') into v from (
  select jsonb_build_object('id', i.id, 'incident_no', i.incident_no, 'kind', i.kind, 'title', i.title, 'priority', i.priority, 'status', i.status, 'detected_at', i.detected_at, 'is_simulated', i.is_simulated,
    'building_name', i.building_name, 'floor_name', i.floor_name, 'place_name', i.place_name, 'location_state', i.location_state, 'camera_id', i.camera_id, 'camera_code', i.camera_code, 'camera_name', i.camera_name, 'escalation_level', i.escalation_level,
    'can_review', private.safety_can(m,'view_incidents') and (m->>'incident_scope' = 'all' or i.assigned_to = (select auth.uid()) or i.priority = 'critical'),
    'can_acknowledge', private.safety_can(m,'acknowledge'), 'can_view_camera', i.camera_id is not null and private.safety_can_camera(m, i.camera_id)) j,
   case i.priority when 'critical' then 0 when 'high' then 1 else 2 end rank, i.detected_at
  from public.safety_incidents i where i.school_id = p_school_id and i.closed_at is null and i.acknowledged_at is null
   and exists (select 1 from public.safety_notifications n where n.incident_id = i.id and n.user_id = (select auth.uid()))
  order by 2, 3 desc limit 50) x;
 return v;
end; $$;

create or replace function private.safety_incident_visible(m jsonb, i public.safety_incidents)
returns boolean language sql stable security definer set search_path = '' as $$
 -- 'assigned' people see what is assigned to them, and what they were personally alerted about
 select private.safety_can(m,'view_incidents') and (m->>'incident_scope' = 'all' or i.assigned_to = (select auth.uid()) or exists (select 1 from public.safety_notifications n where n.incident_id = i.id and n.user_id = (select auth.uid())));
$$;
create or replace function private.safety_incident_row(i public.safety_incidents)
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('id', i.id, 'incident_no', i.incident_no, 'kind', i.kind, 'title', i.title, 'category', i.category_key, 'priority', i.priority, 'status', i.status, 'confidence', i.confidence,
  'detected_at', i.detected_at, 'last_event_at', i.last_event_at, 'event_count', i.event_count, 'camera_id', i.camera_id, 'camera_code', i.camera_code, 'camera_name', i.camera_name,
  'building_name', i.building_name, 'floor_name', i.floor_name, 'place_name', i.place_name, 'location_state', i.location_state, 'is_simulated', i.is_simulated, 'escalation_level', i.escalation_level,
  'assigned_to', i.assigned_to, 'assigned_name', (select private.safety_member(i.school_id, i.assigned_to)->>'name'), 'acknowledged_at', i.acknowledged_at, 'closed_at', i.closed_at,
  'has_evidence', exists (select 1 from public.safety_evidence e where e.incident_id = i.id and e.status = 'stored'));
$$;

create or replace function public.safety_overview(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare m jsonb := private.safety_need(p_school_id, 'view_overview'); v_day timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'; p jsonb := private.safety_plan(p_school_id);
begin
 return jsonb_build_object(
  'cameras', (select jsonb_build_object('total', count(*), 'online', count(*) filter (where c.status = 'online'), 'offline', count(*) filter (where c.status in ('offline','error') and c.is_enabled and c.connection_id is not null), 'not_connected', count(*) filter (where c.connection_id is null), 'connecting', count(*) filter (where c.status = 'connecting' and c.is_enabled),
     'recording', count(*) filter (where c.recording_status = 'recording'), 'not_recording', count(*) filter (where c.recording = 'external' and c.recording_status = 'not_recording'), 'ai_running', count(*) filter (where c.ai_status = 'running'),
     'ai_unavailable', count(*) filter (where c.ai_enabled and c.ai_status = 'unavailable'), 'no_location', count(*) filter (where not exists (select 1 from public.safety_camera_locations l where l.camera_id = c.id)))
     from public.safety_cameras c where c.school_id = p_school_id and not c.is_simulated),
  'simulated_cameras', (select count(*) from public.safety_cameras where school_id = p_school_id and is_simulated),
  'gateways', (select jsonb_build_object('total', count(*) filter (where status <> 'revoked'), 'online', count(*) filter (where status = 'online'), 'last_heartbeat_at', max(last_heartbeat_at)) from public.safety_gateways where school_id = p_school_id),
  'connections', (select jsonb_build_object('total', count(*), 'errors', count(*) filter (where status in ('error','offline'))) from public.safety_connections where school_id = p_school_id),
  'incidents', (select jsonb_build_object('open', count(*) filter (where closed_at is null), 'waiting', count(*) filter (where closed_at is null and acknowledged_at is null), 'critical', count(*) filter (where closed_at is null and priority = 'critical'),
     'today', count(*) filter (where detected_at >= v_day), 'today_confirmed', count(*) filter (where detected_at >= v_day and confirmed_at is not null)) from public.safety_incidents where school_id = p_school_id and kind = 'detection' and not is_simulated),
  'recent', case when private.safety_can(m,'view_incidents') then (select coalesce(jsonb_agg(private.safety_incident_row(i) order by i.detected_at desc),'[]') from (select * from public.safety_incidents x where x.school_id = p_school_id and private.safety_incident_visible(m,x) order by detected_at desc limit 6) i) end,
  'health', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'title', i.title, 'camera_name', i.camera_name, 'camera_code', i.camera_code, 'since', i.detected_at) order by i.detected_at desc),'[]') from (select * from public.safety_incidents where school_id = p_school_id and kind = 'health' and closed_at is null order by detected_at desc limit 10) i),
  'usage', case when m->>'role' = 'Admin' then (select jsonb_object_agg(k, jsonb_build_object('used', private.sub_used(p_school_id,k), 'limit', p->'limits'->k)) from unnest(array['safety_cameras','safety_processing_hours_month','safety_evidence_bytes']) k) end);
end; $$;

create or replace function public.safety_cameras(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare m jsonb := private.safety_need(p_school_id, 'view_overview','view_feeds','register_cameras','edit_locations','configure_detection','view_incidents'); v_all boolean;
begin
 v_all := m->'permissions' ?| array['view_overview','register_cameras','edit_locations','configure_detection'];
 return jsonb_build_object('cameras', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name, 'is_simulated', c.is_simulated, 'is_enabled', c.is_enabled, 'ai_enabled', c.ai_enabled, 'recording', c.recording,
    'status', c.status, 'recording_status', c.recording_status, 'ai_status', c.ai_status, 'status_code', c.status_code, 'last_connected_at', c.last_connected_at, 'last_heartbeat_at', c.last_heartbeat_at,
    'connection_id', c.connection_id, 'connection_kind', k.kind, 'channel', c.channel, 'location', private.safety_locate(p_school_id, c.id), 'can_view', not c.is_simulated and private.safety_can_camera(m, c.id),
    'open_incidents', (select count(*) from public.safety_incidents i where i.camera_id = c.id and i.closed_at is null and i.kind = 'detection'),
    'top_priority', (select case when bool_or(priority='critical') then 'critical' when bool_or(priority='high') then 'high' when count(*)>0 then 'informational' end from public.safety_incidents i where i.camera_id = c.id and i.closed_at is null and i.kind = 'detection')) order by c.code),'[]')
   from public.safety_cameras c left join public.safety_connections k on k.id = c.connection_id where c.school_id = p_school_id and (v_all or private.safety_can_camera(m, c.id))),
  'connections', case when private.safety_can(m,'register_cameras') then (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'kind', k.kind, 'label', k.label, 'gateway_id', k.gateway_id, 'status', k.status, 'error_code', k.error_code, 'last_ok_at', k.last_ok_at, 'sealed_at', k.sealed_at,
     'cameras', (select count(*) from public.safety_cameras c where c.connection_id = k.id)) order by k.label),'[]') from public.safety_connections k where k.school_id = p_school_id) else '[]'::jsonb end,
  'gateways', case when private.safety_can(m,'register_cameras') then (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'status', g.status, 'version', g.version, 'capabilities', g.capabilities, 'engine', g.engine, 'public_key', g.public_key, 'last_heartbeat_at', g.last_heartbeat_at,
     'paired_at', g.paired_at, 'pairing_expires_at', g.pairing_expires_at) order by g.created_at),'[]') from public.safety_gateways g where g.school_id = p_school_id and g.status <> 'revoked') else '[]'::jsonb end);
end; $$;

create or replace function private.safety_camera(p_school_id text, p_camera_id uuid)
returns public.safety_cameras language plpgsql stable security definer set search_path = '' as $$
declare c public.safety_cameras;
begin
 select * into c from public.safety_cameras where school_id = p_school_id and id = p_camera_id;
 if c.id is null then raise exception 'Camera not found' using errcode = 'P0002'; end if; return c;
end; $$;

create or replace function public.safety_save_camera(p_school_id text, p_camera jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_need(p_school_id,'register_cameras'); p jsonb := private.safety_need_plan(p_school_id); c public.safety_cameras; v_id uuid := (p_camera->>'id')::uuid; v_code text := upper(btrim(coalesce(p_camera->>'code',''))); v_name text := btrim(coalesce(p_camera->>'name','')); v_sim boolean := coalesce((p_camera->>'is_simulated')::boolean,false); v_conn uuid := nullif(p_camera->>'connection_id','')::uuid;
begin
 if v_code !~ '^[A-Z0-9][A-Z0-9_-]{1,23}$' then raise exception 'The camera ID needs 2 to 24 letters, numbers or dashes, for example CAM-012'; end if;
 if length(v_name) not between 2 and 60 then raise exception 'Enter a camera name of 2 to 60 characters'; end if;
 if private.safety_private_place(v_name) then raise exception 'Cameras are never allowed in toilets, changing rooms or other private spaces.'; end if;
 if exists (select 1 from public.safety_cameras where school_id = p_school_id and code = v_code and id is distinct from v_id) then raise exception 'Another camera already uses the ID %', v_code; end if;
 if v_id is null then
  perform pg_advisory_xact_lock(hashtextextended('radx_safety_cam:'||p_school_id,0));
  if v_sim then
   if not (private.safety_settings(p_school_id)).simulation_enabled then raise exception 'Turn on simulation mode in Safety Settings first'; end if;
   if (select count(*) from public.safety_cameras where school_id = p_school_id and is_simulated) >= 5 then raise exception 'You can have up to 5 simulated cameras'; end if;
  else
   perform private.safety_need_limit(p_school_id,'safety_cameras',1,p);
  end if;
  insert into public.safety_cameras(school_id, code, name, connection_id, channel, is_simulated, ai_enabled, recording, created_by, status, status_code, ai_status)
   values (p_school_id, v_code, v_name, case when v_sim then null else v_conn end, (p_camera->>'channel')::int, v_sim, coalesce((p_camera->>'ai_enabled')::boolean,false) and not v_sim, coalesce(p_camera->>'recording','none'), (select auth.uid()), case when v_conn is null then 'offline' else 'connecting' end, case when v_sim then 'simulated' when v_conn is null then 'not_connected' end, case when coalesce((p_camera->>'ai_enabled')::boolean,false) then 'unavailable' else 'off' end) returning * into c;
 else
  c := private.safety_camera(p_school_id, v_id);
  update public.safety_cameras set code = v_code, name = v_name, connection_id = case when c.is_simulated then null else coalesce(v_conn, c.connection_id) end, channel = case when p_camera ? 'channel' then (p_camera->>'channel')::int else c.channel end,
   ai_enabled = coalesce((p_camera->>'ai_enabled')::boolean, c.ai_enabled) and not c.is_simulated, recording = coalesce(p_camera->>'recording', c.recording), is_enabled = coalesce((p_camera->>'is_enabled')::boolean, c.is_enabled),
   status = case when (p_camera->>'is_enabled')::boolean = false then 'offline' when coalesce(v_conn, c.connection_id) is null then 'offline' when not c.is_enabled or v_conn is distinct from c.connection_id and v_conn is not null then 'connecting' else c.status end,
   status_code = case when (p_camera->>'is_enabled')::boolean = false then 'turned_off' when c.is_simulated then 'simulated' when coalesce(v_conn, c.connection_id) is null then 'not_connected' when not c.is_enabled or v_conn is distinct from c.connection_id and v_conn is not null then null else c.status_code end,
   ai_status = case when coalesce((p_camera->>'ai_enabled')::boolean, c.ai_enabled) then case when c.ai_status = 'off' then 'unavailable' else c.ai_status end else 'off' end,
   config_version = c.config_version + 1, updated_at = now() where id = v_id returning * into c;
  if not c.is_enabled then perform private.safety_health_close(p_school_id, c.id, null, array['camera_offline','camera_credentials','camera_network','camera_stream','recording_off','ai_stopped']); end if;
 end if;
 perform private.safety_audit(p_school_id, case when v_id is null then 'camera_added' else 'camera_changed' end, 'camera', c.id::text, m, jsonb_build_object('code', c.code, 'name', c.name, 'ai', c.ai_enabled, 'on', c.is_enabled, 'simulated', c.is_simulated));
 return jsonb_build_object('id', c.id);
exception when foreign_key_violation then raise exception 'That connection does not belong to this school';
end; $$;
create or replace function public.safety_delete_camera(p_school_id text, p_camera_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_need(p_school_id,'register_cameras'); c public.safety_cameras := private.safety_camera(p_school_id, p_camera_id);
begin
 perform private.safety_health_close(p_school_id, c.id, null, array['camera_offline','camera_credentials','camera_network','camera_stream','recording_off','ai_stopped']);
 delete from public.safety_live_frames where camera_id = c.id;
 delete from public.safety_cameras where id = c.id;
 perform private.safety_audit(p_school_id,'camera_removed','camera',c.id::text,m,jsonb_build_object('code',c.code,'name',c.name));
end; $$;

-- Connection details arrive already sealed with the gateway's public key. Acadamix cannot open them and never returns them.
create or replace function private.safety_check_sealed(p jsonb) returns jsonb language plpgsql immutable set search_path = '' as $$
begin
 if p is null or jsonb_typeof(p) <> 'object' or concat(p->>'key',p->>'iv',p->>'data') !~ '^[A-Za-z0-9+/=]+$'
   or length(coalesce(p->>'key','')) not between 100 and 1000 or length(coalesce(p->>'iv','')) not between 12 and 40 or length(coalesce(p->>'data','')) not between 16 and 6000 then raise exception 'The connection details are not protected correctly. Reload the page and try again.'; end if;
 return jsonb_build_object('key',p->>'key','iv',p->>'iv','data',p->>'data');
end; $$;
create or replace function public.safety_save_connection(p_school_id text, p_connection jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_need(p_school_id,'register_cameras'); v_id uuid := (p_connection->>'id')::uuid; k public.safety_connections; v_sealed jsonb; g public.safety_gateways;
begin
 perform private.safety_need_plan(p_school_id);
 if v_id is not null then
  select * into k from public.safety_connections where school_id = p_school_id and id = v_id; if k.id is null then raise exception 'Connection not found'; end if;
 end if;
 if length(btrim(coalesce(p_connection->>'label',k.label,''))) not between 2 and 60 then raise exception 'Enter a connection name of 2 to 60 characters'; end if;
 select * into g from public.safety_gateways where school_id = p_school_id and id = coalesce((p_connection->>'gateway_id')::uuid, k.gateway_id) and status <> 'revoked';
 if g.id is null or g.public_key is null then raise exception 'Pair a safety gateway first'; end if;
 if p_connection ? 'sealed' and p_connection->'sealed' <> 'null'::jsonb then v_sealed := private.safety_check_sealed(p_connection->'sealed'); end if;
 if v_id is null then
  if v_sealed is null then raise exception 'Enter the connection details'; end if;
  insert into public.safety_connections(school_id, gateway_id, kind, label, sealed, created_by) values (p_school_id, g.id, p_connection->>'kind', btrim(p_connection->>'label'), v_sealed, (select auth.uid())) returning * into k;
 else
  if g.id <> k.gateway_id and v_sealed is null then raise exception 'Enter the connection details again: they are locked to the old gateway'; end if;
  update public.safety_connections set gateway_id = g.id, label = btrim(coalesce(p_connection->>'label',k.label)), kind = coalesce(p_connection->>'kind',k.kind), sealed = coalesce(v_sealed,k.sealed), sealed_at = case when v_sealed is null then k.sealed_at else now() end,
   status = case when v_sealed is null then k.status else 'connecting' end, updated_at = now() where id = k.id returning * into k;
 end if;
 perform private.safety_audit(p_school_id, case when v_id is null then 'connection_added' else 'connection_changed' end, 'connection', k.id::text, m, jsonb_build_object('label',k.label,'kind',k.kind,'details_replaced',v_sealed is not null));
 return jsonb_build_object('id',k.id);
end; $$;
create or replace function public.safety_delete_connection(p_school_id text, p_connection_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_need(p_school_id,'register_cameras'); v text;
begin
 if exists (select 1 from public.safety_cameras where school_id = p_school_id and connection_id = p_connection_id) then raise exception 'Remove the cameras on this connection first'; end if;
 delete from public.safety_connections where school_id = p_school_id and id = p_connection_id returning label into v;
 if v is null then raise exception 'Connection not found'; end if;
 perform private.safety_audit(p_school_id,'connection_removed','connection',p_connection_id::text,m,jsonb_build_object('label',v));
end; $$;
create or replace function public.safety_test_connection(p_school_id text, p_gateway_id uuid, p_kind text, p_channel integer, p_sealed jsonb default null, p_connection_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; g public.safety_gateways;
begin
 perform private.safety_need(p_school_id,'register_cameras'); perform private.safety_need_plan(p_school_id);
 select * into g from public.safety_gateways where school_id = p_school_id and id = p_gateway_id and status <> 'revoked';
 if g.id is null then raise exception 'Gateway not found'; end if;
 if g.status <> 'online' then raise exception 'The safety gateway is not online, so it cannot test the camera. Check its power and internet.'; end if;
 if p_connection_id is not null then select kind, sealed into p_kind, p_sealed from public.safety_connections where school_id = p_school_id and id = p_connection_id and gateway_id = g.id; end if;
 if p_kind is null or p_kind not in ('onvif','rtsp','nvr') then raise exception 'Unknown connection type'; end if;
 if (select count(*) from public.safety_commands where school_id = p_school_id and created_at > now() - interval '1 minute') >= 10 then raise exception 'Too many tests. Wait a minute and try again.'; end if;
 insert into public.safety_commands(school_id, gateway_id, kind, payload, created_by) values (p_school_id, g.id, 'test_connection', jsonb_build_object('kind',p_kind,'channel',p_channel,'sealed',private.safety_check_sealed(p_sealed)), (select auth.uid())) returning id into v_id;
 return v_id;
end; $$;
create or replace function public.safety_command_result(p_school_id text, p_command_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
 perform private.safety_need(p_school_id,'register_cameras');
 return (select jsonb_build_object('status', case when status in ('waiting','sent') and created_at < now() - interval '60 seconds' then 'expired' else status end, 'result', result) from public.safety_commands where school_id = p_school_id and id = p_command_id and created_by = (select auth.uid()));
end; $$;

-- Gateways
create or replace function public.safety_pair_gateway(p_school_id text, p_name text, p_gateway_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_need_admin(p_school_id); v_raw text := upper(encode(extensions.gen_random_bytes(10),'hex')); v_code text; g public.safety_gateways;
begin
 perform private.safety_need_plan(p_school_id);
 v_code := substr(v_raw,1,5)||'-'||substr(v_raw,6,5)||'-'||substr(v_raw,11,5)||'-'||substr(v_raw,16,5);
 if p_gateway_id is null then
  if (select count(*) from public.safety_gateways where school_id = p_school_id and status <> 'revoked') >= 20 then raise exception 'A school can have up to 20 gateways'; end if;
  if length(btrim(coalesce(p_name,''))) not between 2 and 60 then raise exception 'Enter a gateway name of 2 to 60 characters'; end if;
  insert into public.safety_gateways(school_id,name,created_by,pairing_code_hash,pairing_expires_at) values (p_school_id,btrim(p_name),(select auth.uid()),encode(extensions.digest(v_code,'sha256'),'hex'),now()+interval '30 minutes') returning * into g;
 else
  update public.safety_gateways set pairing_code_hash = encode(extensions.digest(v_code,'sha256'),'hex'), pairing_expires_at = now()+interval '30 minutes', updated_at = now() where school_id = p_school_id and id = p_gateway_id and status <> 'revoked' returning * into g;
  if g.id is null then raise exception 'Gateway not found'; end if;
 end if;
 perform private.safety_audit(p_school_id,'gateway_pairing_started','gateway',g.id::text,m,jsonb_build_object('name',g.name));
 return jsonb_build_object('id',g.id,'code',v_code,'expires_at',g.pairing_expires_at);
end; $$;
create or replace function public.safety_revoke_gateway(p_school_id text, p_gateway_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_need_admin(p_school_id); g public.safety_gateways;
begin
 if exists (select 1 from public.safety_connections where school_id = p_school_id and gateway_id = p_gateway_id) then raise exception 'Move or remove the connections on this gateway first'; end if;
 update public.safety_gateways set status = 'revoked', token_hash = null, pairing_code_hash = null, updated_at = now() where school_id = p_school_id and id = p_gateway_id returning * into g;
 if g.id is null then raise exception 'Gateway not found'; end if;
 perform private.safety_health_close(p_school_id, null, g.id, array['gateway_offline']);
 perform private.safety_audit(p_school_id,'gateway_removed','gateway',g.id::text,m,jsonb_build_object('name',g.name));
end; $$;

-- Placement in School Design
create or replace function public.safety_place_camera(p_school_id text, p_camera_id uuid, p_location jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_need(p_school_id,'edit_locations'); c public.safety_cameras := private.safety_camera(p_school_id, p_camera_id); d public.school_design_projects; b jsonb; f jsonb; r jsonb; v_x numeric; v_z numeric; v_place text := coalesce(p_location->>'place','room');
begin
 if p_location is null then
  delete from public.safety_camera_locations where camera_id = c.id;
  perform private.safety_audit(p_school_id,'camera_location_removed','camera',c.id::text,m,jsonb_build_object('code',c.code));
  return private.safety_locate(p_school_id,c.id);
 end if;
 perform private.safety_need_plan(p_school_id);
 select * into d from public.school_design_projects where school_id = p_school_id;
 if d.school_id is null then raise exception 'Save the School Design first'; end if;
 v_x := round((p_location->>'x')::numeric,3); v_z := round((p_location->>'z')::numeric,3);
 if v_x is null or v_z is null then raise exception 'Place the camera on the plan'; end if;
 if p_location->>'building_id' is not null then
  select x into b from jsonb_array_elements(coalesce(d.design->'buildings','[]')) x where x->>'id' = p_location->>'building_id';
  select x into f from jsonb_array_elements(coalesce(b->'floors','[]')) x where x->>'id' = p_location->>'floor_id';
  if b is null or f is null then raise exception 'That floor is not in the saved School Design. Save the design first.'; end if;
  if p_location->>'room_id' is not null then
   select x into r from jsonb_array_elements(coalesce(d.design->'rooms','[]')) x where x->>'id' = p_location->>'room_id' and x->>'floorId' = f->>'id';
   if r is null then raise exception 'That room is not in the saved School Design. Save the design first.'; end if;
  elsif v_place = 'room' then v_place := 'corridor'; end if;
 elsif v_place in ('room','corridor','staircase') then v_place := 'outdoor'; end if;
 if private.safety_private_place(concat_ws(' ', r->>'name', r->>'type', p_location->>'place_label')) then
  raise exception 'Cameras are never allowed in toilets, changing rooms or other private spaces.' using errcode = '23514'; end if;
 insert into public.safety_camera_locations as l (camera_id,school_id,building_id,floor_id,level,room_id,place,place_label,x,z,mount_height,rotation,fov,range_m,design_revision,placed_by)
  values (c.id,p_school_id,b->>'id',f->>'id',coalesce((f->>'level')::int,0),r->>'id',v_place,left(btrim(coalesce(p_location->>'place_label','')),60),v_x,v_z,coalesce((p_location->>'mount_height')::numeric,2.6),
   mod(mod(coalesce((p_location->>'rotation')::numeric,0),360)+360,360),coalesce((p_location->>'fov')::numeric,90),coalesce((p_location->>'range_m')::numeric,8),d.revision,(select auth.uid()))
 on conflict (camera_id) do update set building_id=excluded.building_id,floor_id=excluded.floor_id,level=excluded.level,room_id=excluded.room_id,place=excluded.place,place_label=excluded.place_label,x=excluded.x,z=excluded.z,mount_height=excluded.mount_height,
  rotation=excluded.rotation,fov=excluded.fov,range_m=excluded.range_m,design_revision=excluded.design_revision,placed_by=excluded.placed_by,placed_at=now();
 perform private.safety_audit(p_school_id,'camera_placed','camera',c.id::text,m,jsonb_build_object('code',c.code,'place',private.safety_place_text(private.safety_locate(p_school_id,c.id))));
 return private.safety_locate(p_school_id,c.id);
end; $$;
create or replace function public.safety_copy_config(p_school_id text, p_from uuid, p_to uuid[])
returns integer language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_need(p_school_id,'edit_locations','configure_detection'); c public.safety_cameras := private.safety_camera(p_school_id,p_from); n int;
begin
 select count(*) into n from public.safety_cameras where school_id = p_school_id and id = any(p_to) and id <> p_from;
 if n = 0 then raise exception 'Choose at least one other camera'; end if;
 if private.safety_can(m,'edit_locations') then
  update public.safety_camera_locations t set mount_height=s.mount_height, fov=s.fov, range_m=s.range_m from public.safety_camera_locations s where s.camera_id = p_from and t.school_id = p_school_id and t.camera_id = any(p_to) and t.camera_id <> p_from;
 end if;
 if private.safety_can(m,'configure_detection') then
  delete from public.safety_rules where school_id = p_school_id and camera_id = any(p_to) and camera_id <> p_from;
  insert into public.safety_rules(school_id,camera_id,category_key,is_enabled,priority,min_confidence,persist_seconds,cooldown_seconds,threshold,active_from,active_until,active_days,group_id,updated_by)
   select r.school_id,t.id,r.category_key,r.is_enabled,r.priority,r.min_confidence,r.persist_seconds,r.cooldown_seconds,r.threshold,r.active_from,r.active_until,r.active_days,r.group_id,(select auth.uid()) from public.safety_rules r join public.safety_cameras t on t.school_id = p_school_id and t.id = any(p_to) and t.id <> p_from where r.camera_id = p_from;
  update public.safety_cameras set config_version = config_version + 1 where school_id = p_school_id and id = any(p_to);
 end if;
 perform private.safety_audit(p_school_id,'camera_settings_copied','camera',c.id::text,m,jsonb_build_object('to',to_jsonb(p_to)));
 return n;
end; $$;
-- The plan itself for the read-only map (building shapes and room names, no seating or student data).
create or replace function public.safety_layout(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
 perform private.safety_need(p_school_id,'view_overview','view_feeds','edit_locations','register_cameras','view_incidents');
 select jsonb_build_object('revision', d.revision, 'design', d.design - array['classSeats','reservedSeats','templates','seating','assignments']) into v from public.school_design_projects d where d.school_id = p_school_id;
 return v;
end; $$;

-- Rules and zones
create or replace function public.safety_rules(p_school_id text, p_camera_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare p jsonb;
begin
 perform private.safety_need(p_school_id,'configure_detection'); p := private.safety_plan(p_school_id);
 if p_camera_id is not null then perform private.safety_camera(p_school_id,p_camera_id); end if;
 return jsonb_build_object('categories',(select coalesce(jsonb_agg(jsonb_build_object('key',c.category_key,'group',c.group_key,'name',c.name,'description',c.description,'maturity',c.maturity,'in_plan',coalesce((p->'features'->>c.feature_key)::boolean,false),
    'uses_threshold',c.default_threshold is not null,'rule',private.safety_rule(p_school_id,p_camera_id,c.category_key),
    'supported',exists (select 1 from public.safety_gateways g where g.school_id = p_school_id and g.status <> 'revoked' and g.capabilities ? c.category_key)) order by c.sort_order),'[]') from public.safety_categories c where c.is_offered),
  'zones',(select coalesce(jsonb_agg(jsonb_build_object('id',z.id,'name',z.name,'kind',z.kind,'polygon',z.polygon) order by z.name),'[]') from public.safety_zones z where z.school_id = p_school_id and z.camera_id = p_camera_id),
  'groups',(select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'name',g.name) order by g.name),'[]') from public.safety_groups g where g.school_id = p_school_id and g.is_active));
end; $$;
create or replace function public.safety_save_rule(p_school_id text, p_camera_id uuid, p_category text, p_rule jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_need(p_school_id,'configure_detection'); r jsonb;
begin
 perform private.safety_need_plan(p_school_id,(select feature_key from public.safety_categories where category_key = p_category));
 if p_camera_id is not null then perform private.safety_camera(p_school_id,p_camera_id); end if;
 if p_rule is null then delete from public.safety_rules where school_id = p_school_id and camera_id is not distinct from p_camera_id and category_key = p_category;
 else
  r := private.safety_rule(p_school_id,p_camera_id,p_category) || p_rule;
  if r->>'group_id' is not null and not exists (select 1 from public.safety_groups where school_id = p_school_id and id = (r->>'group_id')::uuid) then raise exception 'Staff group not found'; end if;
  if (nullif(r->>'active_from','') is null) <> (nullif(r->>'active_until','') is null) then raise exception 'Enter both a start and an end time'; end if;
  insert into public.safety_rules as x (school_id,camera_id,category_key,is_enabled,priority,min_confidence,persist_seconds,cooldown_seconds,threshold,active_from,active_until,active_days,group_id,updated_by)
   values (p_school_id,p_camera_id,p_category,(r->>'is_enabled')::boolean,r->>'priority',(r->>'min_confidence')::numeric,(r->>'persist_seconds')::int,(r->>'cooldown_seconds')::int,(r->>'threshold')::int,nullif(r->>'active_from','')::time,nullif(r->>'active_until','')::time,
    (select coalesce(array_agg(v::int),'{0,1,2,3,4,5,6}') from jsonb_array_elements_text(r->'active_days') v),(r->>'group_id')::uuid,(select auth.uid()))
  on conflict (school_id,camera_id,category_key) do update set is_enabled=excluded.is_enabled,priority=excluded.priority,min_confidence=excluded.min_confidence,persist_seconds=excluded.persist_seconds,cooldown_seconds=excluded.cooldown_seconds,threshold=excluded.threshold,
   active_from=excluded.active_from,active_until=excluded.active_until,active_days=excluded.active_days,group_id=excluded.group_id,updated_by=excluded.updated_by,updated_at=now();
 end if;
 update public.safety_cameras set config_version = config_version + 1 where school_id = p_school_id and (p_camera_id is null or id = p_camera_id);
 perform private.safety_audit(p_school_id,'detection_rule_changed','rule',coalesce(p_camera_id::text,'school')||':'||p_category,m,coalesce(p_rule,'{"reset":true}'::jsonb));
end; $$;
create or replace function public.safety_save_zone(p_school_id text, p_camera_id uuid, p_zone jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_need(p_school_id,'configure_detection'); c public.safety_cameras := private.safety_camera(p_school_id,p_camera_id); v_id uuid := (p_zone->>'id')::uuid; pt jsonb;
begin
 if coalesce((p_zone->>'remove')::boolean,false) then delete from public.safety_zones where school_id = p_school_id and camera_id = c.id and id = v_id;
 else
  if length(btrim(coalesce(p_zone->>'name',''))) not between 2 and 60 then raise exception 'Name the area'; end if;
  if jsonb_typeof(p_zone->'polygon') is distinct from 'array' or jsonb_array_length(p_zone->'polygon') not between 3 and 20 then raise exception 'Mark at least 3 corners of the area'; end if;
  for pt in select * from jsonb_array_elements(p_zone->'polygon') loop if (pt->>0)::numeric not between 0 and 1 or (pt->>1)::numeric not between 0 and 1 then raise exception 'The area is outside the picture'; end if; end loop;
  if v_id is null then
   if (select count(*) from public.safety_zones where camera_id = c.id) >= 10 then raise exception 'Up to 10 areas per camera'; end if;
   insert into public.safety_zones(school_id,camera_id,name,kind,polygon,updated_by) values (p_school_id,c.id,btrim(p_zone->>'name'),p_zone->>'kind',p_zone->'polygon',(select auth.uid())) returning id into v_id;
  else update public.safety_zones set name=btrim(p_zone->>'name'),kind=p_zone->>'kind',polygon=p_zone->'polygon',updated_by=(select auth.uid()),updated_at=now() where school_id = p_school_id and camera_id = c.id and id = v_id; end if;
 end if;
 update public.safety_cameras set config_version = config_version + 1 where id = c.id;
 perform private.safety_audit(p_school_id,'camera_area_changed','camera',c.id::text,m,jsonb_build_object('area',p_zone->>'name','kind',p_zone->>'kind','removed',coalesce((p_zone->>'remove')::boolean,false)));
 return v_id;
end; $$;

-- School settings, groups and access
create or replace function public.safety_get_settings(p_school_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.safety_school_settings; v_sms boolean := false; p jsonb;
begin
 perform private.safety_need(p_school_id,'manage_retention'); s := private.safety_settings(p_school_id); p := private.safety_plan(p_school_id);
 if to_regprocedure('private.sms_automation_on(text,text)') is not null then execute 'select private.sms_automation_on($1,$2)' into v_sms using p_school_id,'general.safety_alert'; end if;
 return jsonb_build_object('settings',to_jsonb(s) - array['school_id','notice_accepted_by','updated_by'],'limits',p->'limits',
  'groups',(select coalesce(jsonb_agg(to_jsonb(g) - array['school_id','updated_by','updated_at'] order by g.is_escalation,g.name),'[]') from public.safety_groups g where g.school_id = p_school_id),
  'access',(select jsonb_agg(jsonb_build_object('role',r,'permissions',coalesce(to_jsonb(a.permissions),to_jsonb(private.safety_default_permissions(r))),'camera_scope',coalesce(a.camera_scope,'selected'),'camera_ids',coalesce(to_jsonb(a.camera_ids),'[]'),
     'incident_scope',coalesce(a.incident_scope,case when r = 'Assistant Principal' then 'assigned' else 'all' end),'is_default',a.id is null) order by o) from unnest(array['Principal','Assistant Principal','Correspondent','Academic Director','Staff','Cashier-Staff','Accountant-Staff']) with ordinality u(r,o)
     left join public.safety_access a on a.school_id = p_school_id and a.role = u.r),
  'people',(select coalesce(jsonb_agg(jsonb_build_object('user_id',r.user_id,'name',coalesce(p2.full_name,r.email),'role',r.role,'access',(select to_jsonb(a) - array['id','school_id','role','updated_by','updated_at'] from public.safety_access a where a.school_id = p_school_id and a.user_id = r.user_id)) order by p2.full_name),'[]')
     from public.school_user_roles r left join public.school_people p2 on p2.school_id = r.school_id and p2.person_id = r.person_id where r.school_id = p_school_id and r.status = 'active' and r.role <> 'Teacher'),
  'channels',jsonb_build_object('in_app',true,'push',true,'sms',coalesce(v_sms,false),'whatsapp',false),
  'reach',(select jsonb_build_object('staff',count(*),'with_login',count(*) filter (where user_id is not null and role <> 'Teacher'),'with_phone',count(*) filter (where nullif(btrim(coalesce(phone,'')),'') is not null)) from private.safety_recipients(p_school_id,'critical',0,null)));
end; $$;
create or replace function public.safety_save_settings(p_school_id text, p_settings jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_need(p_school_id,'manage_retention'); s public.safety_school_settings := private.safety_settings(p_school_id); v_max int; k text;
begin
 for k in select jsonb_object_keys(p_settings) loop if k <> all(array['evidence_enabled','evidence_seconds','evidence_retention_days','incident_retention_days','escalation_minutes','max_escalations','simulation_enabled']) then raise exception 'Unknown setting %', k; end if; end loop;
 if p_settings ? 'simulation_enabled' and m->>'role' <> 'Admin' then raise exception 'Only the school Admin can change simulation mode' using errcode = '42501'; end if;
 v_max := (private.safety_plan(p_school_id)->'limits'->>'safety_retention_days')::int;
 if v_max is not null and v_max > 0 and (p_settings->>'evidence_retention_days')::int > v_max then raise exception 'Your plan keeps evidence for up to % days', v_max; end if;
 update public.safety_school_settings set evidence_enabled=coalesce((p_settings->>'evidence_enabled')::boolean,s.evidence_enabled),evidence_seconds=coalesce((p_settings->>'evidence_seconds')::int,s.evidence_seconds),evidence_retention_days=coalesce((p_settings->>'evidence_retention_days')::int,s.evidence_retention_days),
  incident_retention_days=coalesce((p_settings->>'incident_retention_days')::int,s.incident_retention_days),escalation_minutes=coalesce((p_settings->>'escalation_minutes')::int,s.escalation_minutes),max_escalations=coalesce((p_settings->>'max_escalations')::int,s.max_escalations),
  simulation_enabled=coalesce((p_settings->>'simulation_enabled')::boolean,s.simulation_enabled),updated_by=(select auth.uid()),updated_at=now() where school_id = p_school_id;
 perform private.safety_audit(p_school_id,'settings_changed','settings',p_school_id,m,p_settings);
exception when check_violation then raise exception 'One of the values is outside the allowed range';
end; $$;
create or replace function public.safety_accept_notice(p_school_id text, p_confirmations text[])
returns void language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_need_admin(p_school_id);
begin
 perform private.safety_need_plan(p_school_id); perform private.safety_settings(p_school_id);
 if not (coalesce(p_confirmations,'{}') @> array['signs','notice','private_spaces','human_review','legal_review']) then raise exception 'Confirm every point first'; end if;
 update public.safety_school_settings set notice_accepted_at=now(),notice_accepted_by=(select auth.uid()),notice_accepted_name=m->>'name',updated_at=now() where school_id = p_school_id;
 perform private.safety_audit(p_school_id,'privacy_duties_confirmed','settings',p_school_id,m,jsonb_build_object('confirmed',to_jsonb(p_confirmations)));
end; $$;
create or replace function public.safety_save_group(p_school_id text, p_group jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_need_admin(p_school_id); v_id uuid := (p_group->>'id')::uuid; v_roles text[]; v_users uuid[]; v_pri text[]; v_ch text[];
begin
 perform private.safety_settings(p_school_id);
 if coalesce((p_group->>'remove')::boolean,false) then
  if not exists (select 1 from public.safety_groups where school_id = p_school_id and id <> v_id and is_active and 'critical' = any(priorities)) then raise exception 'At least one group must receive critical alerts'; end if;
  delete from public.safety_groups where school_id = p_school_id and id = v_id;
 else
  select coalesce(array_agg(x),'{}') into v_roles from jsonb_array_elements_text(coalesce(p_group->'roles','[]')) x; select coalesce(array_agg(x::uuid),'{}') into v_users from jsonb_array_elements_text(coalesce(p_group->'user_ids','[]')) x;
  select coalesce(array_agg(x),'{}') into v_pri from jsonb_array_elements_text(coalesce(p_group->'priorities','[]')) x; select coalesce(array_agg(distinct x),'{}') into v_ch from jsonb_array_elements_text(coalesce(p_group->'channels','[]') || '["in_app"]') x;
  if v_roles = '{}' and v_users = '{}' then raise exception 'Choose at least one role or person'; end if;
  if exists (select 1 from unnest(v_users) u where private.safety_member(p_school_id,u) is null) then raise exception 'One of these people is not active staff of this school'; end if;
  if v_id is null then insert into public.safety_groups(school_id,name,roles,user_ids,priorities,channels,is_escalation,updated_by) values (p_school_id,btrim(p_group->>'name'),v_roles,v_users,v_pri,v_ch,coalesce((p_group->>'is_escalation')::boolean,false),(select auth.uid()));
  else update public.safety_groups set name=btrim(p_group->>'name'),roles=v_roles,user_ids=v_users,priorities=v_pri,channels=v_ch,is_escalation=coalesce((p_group->>'is_escalation')::boolean,false),is_active=coalesce((p_group->>'is_active')::boolean,true),updated_by=(select auth.uid()),updated_at=now() where school_id = p_school_id and id = v_id; end if;
  if not exists (select 1 from public.safety_groups where school_id = p_school_id and is_active and 'critical' = any(priorities)) then raise exception 'At least one group must receive critical alerts'; end if;
 end if;
 perform private.safety_audit(p_school_id,'alert_group_changed','group',coalesce(v_id::text,'new'),m,p_group);
exception when unique_violation then raise exception 'Another group already has this name';
end; $$;
create or replace function public.safety_save_access(p_school_id text, p_access jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_need_admin(p_school_id); v_role text := p_access->>'role'; v_user uuid := (p_access->>'user_id')::uuid; v_perms text[]; v_cams uuid[];
begin
 if (v_role is null) = (v_user is null) then raise exception 'Choose a role or a person'; end if;
 if v_role in ('Admin','Teacher') or v_role is not null and v_role <> all(array['Principal','Assistant Principal','Correspondent','Academic Director','Staff','Cashier-Staff','Accountant-Staff']) then raise exception 'This role cannot be changed here'; end if;
 if v_user is not null and coalesce(private.safety_member(p_school_id,v_user)->>'role','Admin') in ('Admin','Teacher') then raise exception 'This person cannot be changed here'; end if;
 delete from public.safety_access where school_id = p_school_id and role is not distinct from v_role and user_id is not distinct from v_user;
 if not coalesce((p_access->>'reset')::boolean,false) then
  select coalesce(array_agg(x),'{}') into v_perms from jsonb_array_elements_text(coalesce(p_access->'permissions','[]')) x;
  select coalesce(array_agg(c.id),'{}') into v_cams from public.safety_cameras c where c.school_id = p_school_id and coalesce(p_access->'camera_ids','[]') ? c.id::text;
  insert into public.safety_access(school_id,role,user_id,permissions,camera_scope,camera_ids,incident_scope,updated_by) values (p_school_id,v_role,v_user,v_perms,coalesce(p_access->>'camera_scope','selected'),v_cams,coalesce(p_access->>'incident_scope','all'),(select auth.uid()));
 end if;
 perform private.safety_audit(p_school_id,'access_changed','access',coalesce(v_role,v_user::text),m,p_access);
end; $$;

-- Incidents
create or replace function public.safety_incidents(p_school_id text, p_filter jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare m jsonb := private.safety_need(p_school_id,'view_incidents'); v_limit int := least(greatest(coalesce((p_filter->>'limit')::int,25),1),100); v_page int := greatest(coalesce((p_filter->>'page')::int,1),1); q text := nullif(btrim(coalesce(p_filter->>'search','')),''); v jsonb;
begin
 with x as (select i from public.safety_incidents i where i.school_id = p_school_id and private.safety_incident_visible(m,i)
   and (p_filter->>'status' is null or case p_filter->>'status' when 'open' then i.closed_at is null when 'closed' then i.closed_at is not null when 'waiting' then i.closed_at is null and i.acknowledged_at is null else i.status = p_filter->>'status' end)
   and (p_filter->>'priority' is null or i.priority = p_filter->>'priority') and (p_filter->>'category' is null or i.category_key = p_filter->>'category') and (p_filter->>'camera_id' is null or i.camera_id = (p_filter->>'camera_id')::uuid)
   and i.kind = coalesce(nullif(p_filter->>'kind',''),'detection') and (p_filter->>'from' is null or i.detected_at >= (p_filter->>'from')::timestamptz) and (p_filter->>'to' is null or i.detected_at < (p_filter->>'to')::timestamptz)
   and (q is null or position(lower(q) in lower(concat_ws(' ',i.incident_no,i.title,i.camera_name,i.camera_code,i.building_name,i.floor_name,i.place_name))) > 0))
 select jsonb_build_object('total',(select count(*) from x),'page',v_page,'rows',(select coalesce(jsonb_agg(private.safety_incident_row(y.i) order by (y.i).detected_at desc),'[]') from (select i from x order by (i).detected_at desc limit v_limit offset (v_page-1)*v_limit) y)) into v;
 return v;
end; $$;
create or replace function public.safety_incident(p_school_id text, p_incident_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_need(p_school_id,'view_incidents'); i public.safety_incidents;
begin
 select * into i from public.safety_incidents where school_id = p_school_id and id = p_incident_id;
 if i.id is null or not private.safety_incident_visible(m,i) then raise exception 'Incident not found' using errcode = 'P0002'; end if;
 return private.safety_incident_row(i) || jsonb_build_object('received_at',i.received_at,'building_id',i.building_id,'floor_id',i.floor_id,'level',i.level,'room_id',i.room_id,'location',i.location,'resolution_notes',i.resolution_notes,'confirmed_at',i.confirmed_at,
  'camera_exists',exists (select 1 from public.safety_cameras c where c.id = i.camera_id and c.school_id = p_school_id),'location_now',case when i.camera_id is null then null else private.safety_locate(p_school_id,i.camera_id) end,
  'can_view_camera',i.camera_id is not null and private.safety_can_camera(m,i.camera_id),
  'evidence',case when private.safety_can(m,'view_evidence') then (select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'mime',e.mime,'bytes',e.bytes,'status',case when e.status = 'stored' and e.expires_at < now() then 'deleted' else e.status end,'captured_at',e.captured_at,'expires_at',e.expires_at) order by e.captured_at),'[]') from public.safety_evidence e where e.incident_id = i.id) end,
  'timeline',(select coalesce(jsonb_agg(jsonb_build_object('at',l.created_at,'action',l.action,'actor',l.actor_name,'role',l.actor_role,'from',l.from_status,'to',l.to_status,'note',l.note,'details',l.details) order by l.id),'[]') from public.safety_log l where l.incident_id = i.id),
  'deliveries',case when m->'permissions' ?| array['acknowledge','confirm','resolve'] then (select coalesce(jsonb_agg(jsonb_build_object('name',n.recipient_name,'role',n.role,'stage',n.stage,'channels',(select jsonb_agg(jsonb_build_object('channel',d.channel,'status',d.status,'reason',d.reason,'at',d.updated_at) order by d.channel) from public.safety_deliveries d where d.notification_id = n.id)) order by n.stage,n.recipient_name),'[]') from public.safety_notifications n where n.incident_id = i.id) end,
  'assignees',case when private.safety_can(m,'resolve') then (select coalesce(jsonb_agg(jsonb_build_object('user_id',u.uid,'name',private.safety_member(p_school_id,u.uid)->>'name','role',private.safety_member(p_school_id,u.uid)->>'role') order by 1),'[]')
     from (select admin_user_id uid from public.school_tenants where school_id = p_school_id union select user_id from public.school_user_roles where school_id = p_school_id and status = 'active' and role <> 'Teacher') u where private.safety_can(private.safety_member(p_school_id,u.uid),'view_incidents')) end);
end; $$;
-- Every step is made by a person, recorded with their name, and never touches a student record.
create or replace function public.safety_incident_action(p_school_id text, p_incident_id uuid, p_action text, p_note text default null, p_assignee uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_need(p_school_id); i public.safety_incidents; v_need text; v_to text; v_uid uuid := (select auth.uid()); v_note text := nullif(btrim(coalesce(p_note,'')),'');
begin
 v_need := case p_action when 'acknowledge' then 'acknowledge' when 'investigate' then 'acknowledge' when 'note' then 'acknowledge' when 'escalate' then 'acknowledge' when 'confirm' then 'confirm' when 'false_alert' then 'confirm' when 'resolve' then 'resolve' when 'reopen' then 'resolve' when 'assign' then 'resolve' end;
 if v_need is null then raise exception 'Unknown action'; end if;
 if not private.safety_can(m,v_need) then raise exception 'Your role does not have this Campus Safety permission. Ask the school Admin.' using errcode = '42501'; end if;
 select * into i from public.safety_incidents where school_id = p_school_id and id = p_incident_id for update;
 if i.id is null or not (private.safety_incident_visible(m,i) or exists (select 1 from public.safety_notifications n where n.incident_id = i.id and n.user_id = v_uid)) then raise exception 'Incident not found' using errcode = 'P0002'; end if;
 if i.closed_at is not null and p_action not in ('reopen','note') then raise exception 'This incident is closed. Reopen it first.'; end if;
 v_to := i.status;
 if p_action = 'acknowledge' then
  if i.acknowledged_at is not null then return private.safety_incident_row(i); end if;   -- two people pressed it at the same moment
  v_to := 'acknowledged'; update public.safety_incidents set status=v_to,acknowledged_at=now(),acknowledged_by=v_uid,next_escalation_at=null where id = i.id;
 elsif p_action = 'investigate' then v_to := 'under_investigation'; update public.safety_incidents set status=v_to,acknowledged_at=coalesce(acknowledged_at,now()),acknowledged_by=coalesce(acknowledged_by,v_uid),next_escalation_at=null where id = i.id;
 elsif p_action = 'confirm' then v_to := 'confirmed'; update public.safety_incidents set status=v_to,confirmed_at=now(),confirmed_by=v_uid,acknowledged_at=coalesce(acknowledged_at,now()),acknowledged_by=coalesce(acknowledged_by,v_uid),next_escalation_at=null where id = i.id;
 elsif p_action = 'false_alert' then
  if v_note is null then raise exception 'Write a short reason. It helps to tune the alerts.'; end if;
  v_to := 'false_alert'; update public.safety_incidents set status=v_to,resolution_notes=v_note,confirmed_at=null,confirmed_by=null,acknowledged_at=coalesce(acknowledged_at,now()),acknowledged_by=coalesce(acknowledged_by,v_uid),closed_at=now(),closed_by=v_uid,next_escalation_at=null where id = i.id;
 elsif p_action = 'resolve' then
  if v_note is null then raise exception 'Write what was done'; end if;
  v_to := 'resolved'; update public.safety_incidents set status=v_to,resolution_notes=v_note,acknowledged_at=coalesce(acknowledged_at,now()),acknowledged_by=coalesce(acknowledged_by,v_uid),closed_at=now(),closed_by=v_uid,next_escalation_at=null where id = i.id;
 elsif p_action = 'reopen' then
  if i.closed_at is null then raise exception 'This incident is already open'; end if;
  v_to := 'under_investigation'; update public.safety_incidents set status=v_to,closed_at=null,closed_by=null where id = i.id;
 elsif p_action = 'escalate' then
  v_to := 'escalated'; update public.safety_incidents set status=v_to,escalation_level=escalation_level+1 where id = i.id; perform private.safety_notify(i.id,i.escalation_level+1);
 elsif p_action = 'assign' then
  if p_assignee is not null and not private.safety_can(private.safety_member(p_school_id,p_assignee),'view_incidents') then raise exception 'This person cannot open incidents. Change their access first.'; end if;
  update public.safety_incidents set assigned_to=p_assignee where id = i.id; v_note := coalesce('Assigned to '||(private.safety_member(p_school_id,p_assignee)->>'name'),'Nobody assigned');
 elsif v_note is null then raise exception 'Write a note'; end if;
 perform private.safety_write_log(p_school_id,'incident.'||p_action,i.id,i.camera_id,m,i.status,v_to,v_note);
 select * into i from public.safety_incidents where id = i.id;
 return private.safety_incident_row(i);
end; $$;
-- Called with the viewer's own sign-in by the safety-media function, which then makes a link that works for one minute.
create or replace function public.safety_open_evidence(p_school_id text, p_evidence_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_need(p_school_id,'view_evidence'); e public.safety_evidence; i public.safety_incidents;
begin
 select * into e from public.safety_evidence where school_id = p_school_id and id = p_evidence_id and status = 'stored' and expires_at > now();
 select * into i from public.safety_incidents where id = e.incident_id;
 if e.id is null or not private.safety_incident_visible(m,i) then raise exception 'This evidence is not available' using errcode = 'P0002'; end if;
 perform private.safety_write_log(p_school_id,'evidence.viewed',i.id,i.camera_id,m,null,null,null,jsonb_build_object('evidence_id',e.id));
 return e.storage_path;
end; $$;

-- Analytics: AI alerts and staff decisions are always counted apart
create or replace function private.safety_range(p_from date, p_to date, out a timestamptz, out b timestamptz) language plpgsql immutable set search_path = '' as $$
begin
 if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 366 then raise exception 'Choose a period of up to one year'; end if;
 a := p_from::timestamp at time zone 'Asia/Kolkata'; b := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
end; $$;
create or replace function public.safety_analytics(p_school_id text, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a timestamptz; b timestamptz; v jsonb;
begin
 perform private.safety_need(p_school_id,'view_overview','export_reports'); perform private.safety_need_plan(p_school_id,'campus_safety.reports');
 select r.a, r.b into a, b from private.safety_range(p_from,p_to) r;
 with i as (select *, (detected_at at time zone 'Asia/Kolkata')::date as day from public.safety_incidents where school_id = p_school_id and kind = 'detection' and not is_simulated and detected_at >= a and detected_at < b)
 select jsonb_build_object(
  'totals',(select jsonb_build_object('ai_detected',count(*),'staff_confirmed',count(*) filter (where confirmed_at is not null),'false_alerts',count(*) filter (where status = 'false_alert'),'resolved',count(*) filter (where status = 'resolved'),'unresolved',count(*) filter (where closed_at is null),
     'ack_seconds',round(percentile_cont(0.5) within group (order by extract(epoch from acknowledged_at - received_at)) filter (where acknowledged_at is not null)),'resolve_seconds',round(percentile_cont(0.5) within group (order by extract(epoch from closed_at - received_at)) filter (where closed_at is not null)),
     'escalated',count(*) filter (where escalation_level > 0)) from i),
  'by_day',(select coalesce(jsonb_agg(jsonb_build_object('day',d::date,'detected',(select count(*) from i where day = d::date),'confirmed',(select count(*) from i where day = d::date and confirmed_at is not null),'false_alerts',(select count(*) from i where day = d::date and status = 'false_alert')) order by d),'[]') from generate_series(p_from::timestamp,p_to::timestamp,interval '1 day') d),
  'by_category',(select coalesce(jsonb_agg(x order by (x->>'detected')::int desc),'[]') from (select jsonb_build_object('category',i.category_key,'name',max(c.name),'detected',count(*),'confirmed',count(*) filter (where confirmed_at is not null),'false_alerts',count(*) filter (where status = 'false_alert')) x from i left join public.safety_categories c using (category_key) group by i.category_key) q),
  'by_place',(select coalesce(jsonb_agg(x order by (x->>'detected')::int desc),'[]') from (select jsonb_build_object('building',coalesce(building_name,case when location_state = 'ok' then 'Campus grounds' else 'Location not set' end),'floor',floor_name,'detected',count(*),'confirmed',count(*) filter (where confirmed_at is not null)) x from i group by building_name,floor_name,(location_state = 'ok')) q),
  'cameras',(select coalesce(jsonb_agg(jsonb_build_object('code',c.code,'name',c.name,'uptime',private.safety_uptime(c.id,c.created_at,a,b),'drops',(select count(*) from public.safety_camera_health h where h.camera_id = c.id and h.status in ('offline','error') and h.at >= a and h.at < b)) order by c.code),'[]') from public.safety_cameras c where c.school_id = p_school_id and not c.is_simulated)) into v;
 return v;
end; $$;
-- Share of the period (from the day the camera was added) in which it was online. Null = nothing measured yet.
create or replace function private.safety_uptime(p_camera uuid, p_created timestamptz, a timestamptz, b timestamptz)
returns numeric language sql stable security definer set search_path = '' as $$
 with r as (select greatest(a,p_created) s, least(b,now()) e),
 h as (select status, greatest(at,(select s from r)) t from (select status, at from public.safety_camera_health where camera_id = p_camera and at < (select e from r) and at >= coalesce((select max(at) from public.safety_camera_health where camera_id = p_camera and at <= (select s from r)),'-infinity')) z),
 g as (select status, t, lead(t,1,(select e from r)) over (order by t) n from h)
 select case when (select e > s from r) and exists (select 1 from g) then round(100 * coalesce(sum(extract(epoch from n - t)) filter (where status = 'online'),0) / nullif(extract(epoch from (select e from r) - (select min(t) from g)),0), 1) end from g;
$$;
create or replace function public.safety_report(p_school_id text, p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_need(p_school_id,'export_reports'); a timestamptz; b timestamptz; v jsonb;
begin
 perform private.safety_need_plan(p_school_id,'campus_safety.reports');
 select r.a, r.b into a, b from private.safety_range(p_from,p_to) r;
 select coalesce(jsonb_agg(private.safety_incident_row(i) || jsonb_build_object('confirmed',i.confirmed_at is not null,'resolution_notes',i.resolution_notes) order by i.detected_at),'[]') into v from (select * from public.safety_incidents where school_id = p_school_id and kind = 'detection' and not is_simulated and detected_at >= a and detected_at < b order by detected_at limit 10000) i;
 perform private.safety_audit(p_school_id,'report_exported','report',p_from||'..'||p_to,m,jsonb_build_object('rows',jsonb_array_length(v)));
 return v;
end; $$;
create or replace function public.safety_history(p_school_id text, p_before bigint default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
 perform private.safety_need_admin(p_school_id);
 return (select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'at',l.created_at,'actor',l.actor_name,'role',l.actor_role,'action',l.action,'note',l.note,'from',l.from_status,'to',l.to_status,
   'incident_no',(select incident_no from public.safety_incidents where id = l.incident_id),'camera',(select code||' '||name from public.safety_cameras where id = l.camera_id)) order by l.id desc),'[]') from (select * from public.safety_log where school_id = p_school_id and (p_before is null or id < p_before) order by id desc limit 100) l);
end; $$;

-- Live view
create or replace function public.safety_view_start(p_school_id text, p_camera_ids uuid[])
returns integer language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_need(p_school_id,'view_feeds'); c record; n int := 0; v_new boolean;
begin
 perform private.safety_need_plan(p_school_id);
 if (private.safety_settings(p_school_id)).notice_accepted_at is null then raise exception 'The school Admin must confirm the privacy points in Safety Settings first'; end if;
 if cardinality(p_camera_ids) > 16 then raise exception 'Up to 16 cameras at a time'; end if;
 for c in select * from public.safety_cameras where school_id = p_school_id and id = any(p_camera_ids) and is_enabled and not is_simulated loop
  if not private.safety_can_camera(m,c.id) then raise exception 'You are not allowed to watch camera %', c.code using errcode = '42501'; end if;
  v_new := not exists (select 1 from public.safety_view_sessions where camera_id = c.id and user_id = (select auth.uid()) and expires_at > now());
  insert into public.safety_view_sessions(school_id,camera_id,user_id,expires_at) values (p_school_id,c.id,(select auth.uid()),now()+interval '45 seconds')
   on conflict (camera_id,user_id) do update set expires_at=excluded.expires_at, started_at=case when v_new then now() else public.safety_view_sessions.started_at end;
  if v_new then perform private.safety_write_log(p_school_id,'camera.watched',null,c.id,m,null,null,null); end if;
  n := n + 1;
 end loop;
 return n;
end; $$;
create or replace function public.safety_view_frames(p_school_id text, p_camera_ids uuid[], p_after jsonb default '{}'::jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$
 -- needs a running view session, which safety_view_start only gives to people allowed to watch
 select coalesce(jsonb_object_agg(f.camera_id, jsonb_build_object('at',f.taken_at,'jpeg',replace(encode(f.jpeg,'base64'),E'\n',''))),'{}') from public.safety_live_frames f
  join public.safety_view_sessions v on v.camera_id = f.camera_id and v.user_id = (select auth.uid()) and v.expires_at > now()
  where f.school_id = p_school_id and v.school_id = p_school_id and f.camera_id = any(p_camera_ids) and f.taken_at > now() - interval '20 seconds' and f.taken_at > coalesce((p_after->>f.camera_id::text)::timestamptz,'-infinity')
   and private.safety_can_camera(private.safety_member(p_school_id,(select auth.uid())),f.camera_id);
$$;
create or replace function public.safety_view_stop(p_school_id text, p_camera_ids uuid[])
returns void language sql security definer set search_path = '' as $$ update public.safety_view_sessions set expires_at = now() where school_id = p_school_id and user_id = (select auth.uid()) and camera_id = any(p_camera_ids); $$;

-- Browser notifications for this device
create or replace function public.safety_push_save(p_school_id text, p_subscription jsonb, p_on boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
 perform private.safety_need(p_school_id);
 delete from public.safety_push_subscriptions where endpoint = p_subscription->>'endpoint';
 if p_on then
  if coalesce(p_subscription->'keys'->>'p256dh','') = '' or coalesce(p_subscription->'keys'->>'auth','') = '' then raise exception 'This browser did not give a valid notification address'; end if;
  -- the server will call this address, so only the real browser push services are accepted
  if coalesce(p_subscription->>'endpoint','') !~ '^https://([a-z0-9-]+\.)*(googleapis\.com|mozilla\.com|windows\.com|push\.apple\.com)/' then raise exception 'This browser''s notification service is not supported'; end if;
  insert into public.safety_push_subscriptions(school_id,user_id,endpoint,subscription) values (p_school_id,(select auth.uid()),p_subscription->>'endpoint',jsonb_build_object('endpoint',p_subscription->>'endpoint','keys',p_subscription->'keys'));
 end if;
end; $$;

-- Simulation: goes through the same rules, always labelled, never leaves Acadamix, never counted in reports
create or replace function public.safety_simulate(p_school_id text, p_camera_id uuid, p_category text, p_confidence numeric default 0.9)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m jsonb := private.safety_need_admin(p_school_id); c public.safety_cameras := private.safety_camera(p_school_id,p_camera_id); v jsonb;
begin
 perform private.safety_need_plan(p_school_id);
 if not (private.safety_settings(p_school_id)).simulation_enabled then raise exception 'Turn on simulation mode in Safety Settings first'; end if;
 perform private.safety_audit(p_school_id,'simulation_run','camera',c.id::text,m,jsonb_build_object('category',p_category));
 v := private.safety_ingest(c,null,jsonb_build_object('uid','sim-'||gen_random_uuid(),'category',p_category,'confidence',p_confidence,'persisted_seconds',3600,'detected_at',now(),'detector','simulation'),true);
 return v;
end; $$;

------------------------------------------------------------------------------
-- 7. Functions for the gateway (service role only; the edge function passes the hash of the gateway's own key)
------------------------------------------------------------------------------
create or replace function private.safety_gateway(p_token_hash text)
returns public.safety_gateways language plpgsql stable security definer set search_path = '' as $$
declare g public.safety_gateways;
begin
 select * into g from public.safety_gateways where token_hash = p_token_hash and status in ('online','offline');
 if g.id is null then raise exception 'gateway_unauthorised' using errcode = '42501'; end if;
 if exists (select 1 from public.school_tenants where school_id = g.school_id and account_status = 'suspended') then raise exception 'school_suspended' using errcode = '42501'; end if;
 return g;
end; $$;
create or replace function public.safety_gw_pair(p_code_hash text, p_token_hash text, p_public_key text, p_version text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare g public.safety_gateways;
begin
 update public.safety_gateways set status='online',token_hash=p_token_hash,public_key=p_public_key,version=left(p_version,40),pairing_code_hash=null,pairing_expires_at=null,paired_at=now(),last_heartbeat_at=now(),updated_at=now()
  where pairing_code_hash = p_code_hash and pairing_expires_at > now() and status <> 'revoked' returning * into g;
 if g.id is null then raise exception 'pairing_code_invalid' using errcode = '42501'; end if;
 perform private.safety_write_log(g.school_id,'gateway_paired',null,null,null,null,null,g.name);
 return jsonb_build_object('gateway_id',g.id,'school_id',g.school_id,'name',g.name);
end; $$;
create or replace function private.safety_gw_config_body(g public.safety_gateways)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare p jsonb := private.safety_plan(g.school_id); s public.safety_school_settings; v_run boolean; v_ai boolean; v_max bigint := (p->'limits'->>'safety_processing_hours_month')::bigint;
begin
 select * into s from public.safety_school_settings where school_id = g.school_id;
 v_run := (p->>'active')::boolean and s.notice_accepted_at is not null;
 v_ai := v_run and (v_max is null or coalesce(private.sub_used(g.school_id,'safety_processing_hours_month'),0) < v_max);
 return jsonb_build_object('active',v_run,'reason',case when not (p->>'active')::boolean then 'not_in_plan' when s.notice_accepted_at is null then 'module_not_activated' when not v_ai then 'processing_limit' end,
  'timezone',coalesce(s.timezone,'Asia/Kolkata'),'evidence',jsonb_build_object('enabled',coalesce(s.evidence_enabled,false),'seconds',s.evidence_seconds),
  'cameras',case when not v_run then '[]'::jsonb else (select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'code',c.code,'channel',c.channel,'ai',c.ai_enabled and v_ai,'recording',c.recording,'connection',jsonb_build_object('id',k.id,'kind',k.kind,'sealed',k.sealed),
     'rules',case when c.ai_enabled and v_ai then (select coalesce(jsonb_agg(private.safety_rule(g.school_id,c.id,t.category_key) - array['camera_id','source','group_id','priority'] order by t.sort_order),'[]') from public.safety_categories t where t.is_offered and coalesce((p->'features'->>t.feature_key)::boolean,false) and (private.safety_rule(g.school_id,c.id,t.category_key)->>'is_enabled')::boolean) else '[]'::jsonb end,
     'zones',(select coalesce(jsonb_agg(jsonb_build_object('kind',z.kind,'polygon',z.polygon) order by z.id),'[]') from public.safety_zones z where z.camera_id = c.id)) order by c.id),'[]')
    from public.safety_cameras c join public.safety_connections k on k.id = c.connection_id where k.gateway_id = g.id and c.is_enabled) end);
end; $$;
create or replace function public.safety_gw_config(p_token_hash text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb := private.safety_gw_config_body(private.safety_gateway(p_token_hash));
begin return v || jsonb_build_object('hash',md5(v::text)); end; $$;
create or replace function public.safety_gw_heartbeat(p_token_hash text, p_report jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare g public.safety_gateways := private.safety_gateway(p_token_hash); r jsonb; c public.safety_cameras; v_secs bigint := 0; v_cmds jsonb; v_status text; v_ai text; v_rec text; v_cap jsonb;
begin
 select coalesce(jsonb_agg(category_key order by sort_order),'[]') into v_cap from public.safety_categories where coalesce(p_report->'capabilities','[]') ? category_key;
 update public.safety_gateways set status='online',last_heartbeat_at=now(),version=left(coalesce(p_report->>'version',version),40),capabilities=v_cap,engine=case when length(coalesce(p_report->'engine','{}')::text) < 2000 then coalesce(p_report->'engine','{}') else engine end,updated_at=now() where id = g.id;
 perform private.safety_health_close(g.school_id,null,g.id,array['gateway_offline']);
 for r in select * from jsonb_array_elements(coalesce(p_report->'cameras','[]')) loop
  select cam.* into c from public.safety_cameras cam join public.safety_connections k on k.id = cam.connection_id where cam.id = (r->>'id')::uuid and k.gateway_id = g.id and cam.is_enabled for update of cam;
  if c.id is null then continue; end if;   -- never trust a camera id from another gateway or school
  v_status := case when r->>'status' in ('online','offline','connecting','error') then r->>'status' else 'error' end;
  v_ai := case when not c.ai_enabled then 'off' when r->>'ai' = 'running' then 'running' else 'unavailable' end;
  v_rec := case when c.recording = 'external' and r->>'recording' in ('recording','not_recording') then r->>'recording' else 'unknown' end;
  perform private.safety_set_camera(c,v_status,case when r->>'code' ~ '^[a-z_]{2,40}$' then r->>'code' end,v_rec,v_ai);
  update public.safety_connections set status=case when v_status='online' then 'online' else v_status end,error_code=case when v_status='online' then null else r->>'code' end,last_ok_at=case when v_status='online' then now() else last_ok_at end where id = c.connection_id;
  v_secs := v_secs + least(greatest(coalesce((r->>'processed_seconds')::numeric,0),0),3600)::bigint;
 end loop;
 if v_secs > 0 then insert into public.safety_usage(school_id,day,processing_seconds) values (g.school_id,(now() at time zone 'Asia/Kolkata')::date,v_secs) on conflict (school_id,day) do update set processing_seconds=public.safety_usage.processing_seconds+excluded.processing_seconds; end if;
 with q as (update public.safety_commands set status='sent' where gateway_id = g.id and status='waiting' and created_at > now() - interval '60 seconds' returning id,kind,payload) select coalesce(jsonb_agg(to_jsonb(q)),'[]') into v_cmds from q;
 return jsonb_build_object('hash',md5(private.safety_gw_config_body(g)::text),'commands',v_cmds,'watching',(select coalesce(jsonb_agg(distinct v.camera_id),'[]') from public.safety_view_sessions v join public.safety_cameras cam on cam.id = v.camera_id join public.safety_connections k on k.id = cam.connection_id where k.gateway_id = g.id and v.expires_at > now()));
end; $$;
create or replace function private.safety_gw_camera(g public.safety_gateways, p_camera uuid)
returns public.safety_cameras language plpgsql stable security definer set search_path = '' as $$
declare c public.safety_cameras;
begin
 select cam.* into c from public.safety_cameras cam join public.safety_connections k on k.id = cam.connection_id where cam.id = p_camera and cam.school_id = g.school_id and k.gateway_id = g.id;
 if c.id is null then raise exception 'camera_not_on_gateway' using errcode = '42501'; end if; return c;
end; $$;
create or replace function public.safety_gw_event(p_token_hash text, p_event jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare g public.safety_gateways := private.safety_gateway(p_token_hash);
begin return private.safety_ingest(private.safety_gw_camera(g,(p_event->>'camera_id')::uuid),g.id,p_event,false); end; $$;
create or replace function public.safety_gw_evidence(p_token_hash text, p_incident_id uuid, p_mime text, p_bytes bigint, p_sha256 text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare g public.safety_gateways := private.safety_gateway(p_token_hash); i public.safety_incidents; s public.safety_school_settings; p jsonb; v_id uuid := gen_random_uuid(); v_days int; v_max int; v_path text;
begin
 select * into i from public.safety_incidents where id = p_incident_id and school_id = g.school_id and gateway_id = g.id and kind = 'detection' and not is_simulated;
 if i.id is null then raise exception 'incident_not_found' using errcode = '42501'; end if;
 s := private.safety_settings(g.school_id); p := private.safety_plan(g.school_id);
 if not s.evidence_enabled then return jsonb_build_object('refused','evidence_off'); end if;
 if (select count(*) from public.safety_evidence where incident_id = i.id) >= 6 then return jsonb_build_object('refused','enough_evidence'); end if;
 begin perform private.safety_need_limit(g.school_id,'safety_evidence_bytes',p_bytes,p); exception when raise_exception then return jsonb_build_object('refused','storage_limit'); end;
 v_max := (p->'limits'->>'safety_retention_days')::int; v_days := case when coalesce(v_max,0) > 0 then least(v_max,s.evidence_retention_days) else s.evidence_retention_days end;
 v_path := g.school_id||'/'||i.id||'/'||v_id||case p_mime when 'video/mp4' then '.mp4' else '.jpg' end;
 insert into public.safety_evidence(id,school_id,incident_id,storage_path,mime,bytes,sha256,expires_at) values (v_id,g.school_id,i.id,v_path,p_mime,p_bytes,p_sha256,now()+make_interval(days=>v_days));
 return jsonb_build_object('id',v_id,'path',v_path);
end; $$;
create or replace function public.safety_gw_evidence_done(p_token_hash text, p_evidence_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare g public.safety_gateways := private.safety_gateway(p_token_hash); e public.safety_evidence;
begin
 select * into e from public.safety_evidence where id = p_evidence_id and school_id = g.school_id and status = 'uploading';
 if e.id is null then return; end if;
 -- the file must really be in storage; its true size replaces the announced one
 if not exists (select 1 from storage.objects where bucket_id = 'safety-evidence' and name = e.storage_path) then raise exception 'evidence_missing'; end if;
 update public.safety_evidence set status='stored',bytes=coalesce((select nullif((metadata->>'size')::bigint,0) from storage.objects where bucket_id='safety-evidence' and name=e.storage_path),bytes) where id = e.id;
 perform private.safety_write_log(e.school_id,'evidence.stored',e.incident_id,null,null,null,null,null,jsonb_build_object('evidence_id',e.id,'mime',e.mime));
end; $$;
create or replace function public.safety_gw_frame(p_token_hash text, p_camera_id uuid, p_jpeg text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare g public.safety_gateways := private.safety_gateway(p_token_hash); c public.safety_cameras := private.safety_gw_camera(g,p_camera_id); v bytea := decode(p_jpeg,'base64');
begin
 if not exists (select 1 from public.safety_view_sessions where camera_id = c.id and expires_at > now()) then delete from public.safety_live_frames where camera_id = c.id; return false; end if;
 if substring(v from 1 for 2) <> '\xffd8'::bytea then raise exception 'not_a_jpeg'; end if;
 insert into public.safety_live_frames(camera_id,school_id,jpeg) values (c.id,g.school_id,v) on conflict (camera_id) do update set jpeg=excluded.jpeg,taken_at=now();
 return true;
end; $$;
create or replace function public.safety_gw_command_done(p_token_hash text, p_command_id uuid, p_result jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare g public.safety_gateways := private.safety_gateway(p_token_hash);
begin
 -- keep only known, harmless fields: no addresses, no passwords, no raw error text
 update public.safety_commands set status='done',finished_at=now(),payload='{}'::jsonb,result=jsonb_strip_nulls(jsonb_build_object('ok',(p_result->>'ok')::boolean,'code',case when p_result->>'code' ~ '^[a-z_]{2,40}$' then p_result->>'code' end,'width',(p_result->>'width')::int,'height',(p_result->>'height')::int,'fps',(p_result->>'fps')::numeric,'codec',left(p_result->>'codec',20),
   'channels',(select jsonb_agg(x::int) from (select * from jsonb_array_elements_text(coalesce(p_result->'channels','[]')) limit 128) q(x) where x ~ '^\d{1,3}$'),'maker',left(regexp_replace(p_result->>'maker','[^A-Za-z0-9 ._-]','','g'),40),'model',left(regexp_replace(p_result->>'model','[^A-Za-z0-9 ._-]','','g'),40))) where id = p_command_id and gateway_id = g.id;
end; $$;

------------------------------------------------------------------------------
-- 8. Functions for the delivery worker (service role only)
------------------------------------------------------------------------------
create or replace function public.safety_worker_secret_ok(p_secret text)
returns boolean language sql stable security definer set search_path = '' as $$ select length(coalesce(p_secret,'')) >= 32 and exists (select 1 from vault.decrypted_secrets where name = 'safety_worker_secret' and decrypted_secret = p_secret); $$;
create or replace function public.safety_worker_claim(p_limit integer default 50)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
 with q as (select id from public.safety_deliveries where status = 'queued' and channel in ('push','email') and next_attempt_at <= now() order by next_attempt_at limit least(p_limit,200) for update skip locked),
 u as (update public.safety_deliveries d set status='sending',attempts=attempts+1,updated_at=now() from q where d.id = q.id returning d.*)
 select coalesce(jsonb_agg(jsonb_build_object('id',u.id,'channel',u.channel,'email',case when u.channel = 'email' then u.address end,'attempts',u.attempts,'incident_id',i.id,'title',i.title,'priority',i.priority,'camera_code',i.camera_code,
   'place',private.safety_place_text(jsonb_build_object('state',i.location_state,'building_name',i.building_name,'floor_name',i.floor_name,'place_name',i.place_name)),'detected_at',i.detected_at,'closed',i.closed_at is not null,
   'subscriptions',case when u.channel = 'push' then (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'subscription',s.subscription)),'[]') from public.safety_push_subscriptions s where s.school_id = u.school_id and s.user_id = n.user_id) end)),'[]')
  into v from u join public.safety_notifications n on n.id = u.notification_id join public.safety_incidents i on i.id = n.incident_id;
 return v;
end; $$;
create or replace function public.safety_worker_finish(p_id uuid, p_outcome text, p_reason text default null, p_ref text default null, p_dead uuid[] default '{}')
returns void language plpgsql security definer set search_path = '' as $$
begin
 delete from public.safety_push_subscriptions where id = any(p_dead);
 update public.safety_deliveries set updated_at=now(),provider_ref=coalesce(left(p_ref,200),provider_ref),reason=left(p_reason,200),
  status=case when p_outcome = 'retry' and attempts < 5 then 'queued' when p_outcome in ('sent','not_sent') then p_outcome else 'failed' end,
  next_attempt_at=now()+make_interval(secs=>(20*power(3,attempts-1))::int) where id = p_id and status = 'sending';
end; $$;
create or replace function public.safety_worker_expired_evidence(p_limit integer default 100)
returns jsonb language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'path',storage_path)),'[]') from (select id,storage_path from public.safety_evidence where (status = 'stored' and expires_at < now()) or (status = 'uploading' and captured_at < now() - interval '1 day') order by expires_at limit least(p_limit,500)) e;
$$;
create or replace function public.safety_worker_evidence_deleted(p_ids uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare e record;
begin
 for e in update public.safety_evidence set status='deleted',deleted_at=now() where id = any(p_ids) and status <> 'deleted' returning school_id,incident_id,id loop perform private.safety_write_log(e.school_id,'evidence.deleted',e.incident_id,null,null,null,null,'Removed by the retention setting',jsonb_build_object('evidence_id',e.id)); end loop;
end; $$;

------------------------------------------------------------------------------
-- 9. RADX Control Center: availability, categories and usage. Counts only, never footage or incident details.
------------------------------------------------------------------------------
create or replace function public.cc_safety_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
 perform private.platform_require('safety.read');
 return jsonb_build_object('settings',(select to_jsonb(s) - array['id','updated_by'] from public.safety_platform_settings s where id),
  'categories',(select jsonb_agg(to_jsonb(c) order by c.sort_order) from public.safety_categories c),
  'health',jsonb_build_object('worker_secret',exists (select 1 from vault.decrypted_secrets where name = 'safety_worker_secret'),'deliveries_waiting',(select count(*) from public.safety_deliveries where status in ('queued','sending')),'failed_24h',(select count(*) from public.safety_deliveries where status = 'failed' and updated_at > now() - interval '1 day')),
  'schools',(select coalesce(jsonb_agg(x order by x->>'school_name'),'[]') from (select jsonb_build_object('school_id',t.school_id,'school_name',t.school_name,'plan',p->>'plan_name','entitled',(p->>'entitled')::boolean,'active',(p->>'active')::boolean,'activated',ss.notice_accepted_at is not null,'limits',p->'limits',
     'cameras',(select count(*) from public.safety_cameras c where c.school_id = t.school_id and not c.is_simulated),'cameras_online',(select count(*) from public.safety_cameras c where c.school_id = t.school_id and c.status = 'online'),
     'gateways',(select count(*) from public.safety_gateways g where g.school_id = t.school_id and g.status <> 'revoked'),'gateways_online',(select count(*) from public.safety_gateways g where g.school_id = t.school_id and g.status = 'online'),
     'processing_hours',private.sub_used(t.school_id,'safety_processing_hours_month'),'evidence_bytes',private.sub_used(t.school_id,'safety_evidence_bytes'),
     'alerts_30d',(select count(*) from public.safety_incidents i where i.school_id = t.school_id and i.kind = 'detection' and not i.is_simulated and i.detected_at > now() - interval '30 days'),'false_30d',(select count(*) from public.safety_incidents i where i.school_id = t.school_id and i.status = 'false_alert' and not i.is_simulated and i.detected_at > now() - interval '30 days')) x
     from public.school_tenants t left join public.safety_school_settings ss on ss.school_id = t.school_id cross join lateral private.safety_plan(t.school_id) p) q));
end; $$;
create or replace function public.cc_safety_update(p_action text, p_params jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; o jsonb; n jsonb;
begin
 v := private.platform_require('safety.manage'); v_reason := private.platform_need_reason(p_reason);
 if p_action = 'settings' then
  select to_jsonb(s) into o from public.safety_platform_settings s where id;
  update public.safety_platform_settings set is_available=coalesce((p_params->>'is_available')::boolean,is_available),gateway_stale_seconds=coalesce((p_params->>'gateway_stale_seconds')::int,gateway_stale_seconds),updated_by=v.user_id,updated_at=now() where id returning to_jsonb(public.safety_platform_settings.*) into n;
 elsif p_action = 'category' then
  select to_jsonb(c) into o from public.safety_categories c where category_key = p_params->>'category_key'; if o is null then raise exception 'Category not found'; end if;
  update public.safety_categories set is_offered=coalesce((p_params->>'is_offered')::boolean,is_offered),default_enabled=coalesce((p_params->>'default_enabled')::boolean,default_enabled),default_priority=coalesce(p_params->>'default_priority',default_priority),default_confidence=coalesce((p_params->>'default_confidence')::numeric,default_confidence),
   default_persist_seconds=coalesce((p_params->>'default_persist_seconds')::int,default_persist_seconds),default_cooldown_seconds=coalesce((p_params->>'default_cooldown_seconds')::int,default_cooldown_seconds) where category_key = p_params->>'category_key' returning to_jsonb(public.safety_categories.*) into n;
 else raise exception 'Unknown action'; end if;
 perform private.platform_audit(v,'safety.'||p_action,'safety',coalesce(p_params->>'category_key','platform'),null,o,n,v_reason);
 return n;
exception when check_violation then raise exception 'One of the values is outside the allowed range';
end; $$;

------------------------------------------------------------------------------
-- 10. SMS event, schedule and function access
------------------------------------------------------------------------------
do $$ declare d text; begin
 if to_regprocedure('private.sms_event_kind(text)') is not null then
  d := pg_get_functiondef('private.sms_event_kind(text)'::regprocedure);
  if position('general.safety_alert' in d) = 0 then execute replace(d, 'when ''general.event_reminder'' then ''manual''', 'when ''general.event_reminder'' then ''manual'' when ''general.safety_alert'' then ''trigger'''); end if;
 end if;
end $$;
-- A plan without Campus Safety can still be published without filling in its limits (they count as 0).
do $$ declare d text := pg_get_functiondef('public.cc_sub_plan_action(text,jsonb,text)'::regprocedure); v_old text := 'where l.version_id = d.id and l.limit_key = c.limit_key))'; begin
 if position('campus_safety.monitoring' in d) = 0 then
  if position(v_old in d) = 0 then raise exception 'cc_sub_plan_action has changed; update this migration'; end if;
  execute replace(d, v_old, 'where l.version_id = d.id and l.limit_key = c.limit_key) and (c.limit_key not like ''safety\_%'' or exists (select 1 from public.subscription_plan_features pf where pf.version_id = d.id and pf.feature_key = ''campus_safety.monitoring'' and pf.is_enabled)))');
 end if;
end $$;
do $$ begin
 if not exists (select 1 from vault.secrets where name = 'safety_worker_secret') then perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'safety_worker_secret','Shared secret for Campus Safety alert delivery'); end if;
 if not exists (select 1 from cron.job where jobname = 'radx-safety-tick') then perform cron.schedule('radx-safety-tick','* * * * *','select private.safety_tick();'); end if;
 if not exists (select 1 from cron.job where jobname = 'radx-safety-worker') then
  perform cron.schedule('radx-safety-worker','* * * * *',$job$ select private.safety_wake_worker() where exists (select 1 from public.safety_deliveries where status = 'queued' and channel in ('push','email') and next_attempt_at <= now()) or (extract(minute from now())::int = 11 and exists (select 1 from public.safety_evidence where status <> 'deleted' and expires_at < now())); $job$);
 end if;
end $$;
do $$ declare f record; begin
 for f in select p.oid::regprocedure sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'private' and p.proname like 'safety\_%') or (n.nspname = 'public' and (p.proname like 'safety\_%' or p.proname like 'cc\_safety\_%')) loop
  execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  if f.nspname = 'public' then
   if f.proname like 'safety\_gw\_%' or f.proname like 'safety\_worker\_%' then execute format('grant execute on function %s to service_role', f.sig);
   else execute format('grant execute on function %s to authenticated', f.sig); end if;
  end if;
 end loop;
end $$;
