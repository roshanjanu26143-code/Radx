-- Campus Safety: teachers see the warning in the Teacher Portal, detection updates, and RADX sees no alert numbers of a school.
-- Teachers have no Acadamix login. After their normal portal sign-in the server gives that phone a separate random key that can do
-- three things only: read the short warning, turn phone alerts on or off, and end itself. The database keeps its fingerprint, never the key.
create table if not exists public.safety_teacher_devices (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  person_id text not null,
  token_hash text not null unique,
  endpoint text unique check (endpoint ~ '^https://' and length(endpoint) < 1000),
  subscription jsonb check (length(subscription::text) < 4000),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists safety_teacher_devices_person_idx on public.safety_teacher_devices(school_id, person_id);
alter table public.safety_teacher_devices enable row level security;
revoke all on public.safety_teacher_devices from public, anon, authenticated;
grant select, insert, update, delete on public.safety_teacher_devices to service_role;

-- A teacher who left, or whose login is suspended, stops getting alerts at once.
create or replace function private.safety_teacher_ok(p_school_id text, p_person_id text)
returns boolean language sql stable security definer set search_path = '' as $$
 select exists (select 1 from public.school_people p join public.school_tenants t on t.school_id = p.school_id
   where p.school_id = p_school_id and p.person_id = p_person_id and p.record_type = 'Teacher' and t.account_status is distinct from 'suspended'
    and not (lower(btrim(coalesce(p.details->>'status',''))) = any(coalesce((select inactive_statuses from public.subscription_settings where id),'{}'))))
  and not exists (select 1 from public.school_user_roles r where r.school_id = p_school_id and r.person_id = p_person_id and r.status <> 'active');
$$;
-- The phone behind a key, or nothing.
create or replace function private.safety_teacher_device(p_token text)
returns public.safety_teacher_devices language sql stable security definer set search_path = '' as $$
 select d.* from public.safety_teacher_devices d where length(coalesce(p_token,'')) between 32 and 200 and d.token_hash = encode(extensions.digest(p_token,'sha256'),'hex')
  and d.expires_at > now() and private.safety_teacher_ok(d.school_id, d.person_id);
$$;

-- Called by the attendance function right after it checked the teacher's password. Null = this school does not use Campus Safety.
create or replace function public.safety_worker_teacher_open(p_school_id text, p_person_id text)
returns text language plpgsql security definer set search_path = '' as $$
declare v text; p jsonb := private.safety_plan(p_school_id);
begin
 if not ((p->>'available')::boolean and (p->>'entitled')::boolean and (p->>'active')::boolean) or not private.safety_teacher_ok(p_school_id, p_person_id)
  or not exists (select 1 from public.safety_school_settings where school_id = p_school_id and notice_accepted_at is not null) then return null; end if;
 v := encode(extensions.gen_random_bytes(32),'hex');
 insert into public.safety_teacher_devices(school_id, person_id, token_hash, expires_at) values (p_school_id, p_person_id, encode(extensions.digest(v,'sha256'),'hex'), now() + interval '12 hours');
 -- keep the five newest of this teacher
 delete from public.safety_teacher_devices where school_id = p_school_id and person_id = p_person_id and id not in (
  select id from public.safety_teacher_devices where school_id = p_school_id and person_id = p_person_id order by last_seen_at desc, created_at desc limit 5);
 return v;
end; $$;

-- The short warning. Reading it is what marks the alert as delivered to this teacher.
create or replace function public.safety_worker_teacher_alerts(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare d public.safety_teacher_devices := private.safety_teacher_device(p_token); v jsonb;
begin
 if d.id is null then return null; end if;
 if d.last_seen_at < now() - interval '1 minute' then
  update public.safety_teacher_devices set last_seen_at = now(), expires_at = case when subscription is not null then now() + interval '90 days' else expires_at end where id = d.id;
 end if;
 update public.safety_deliveries x set status = 'delivered', reason = null, updated_at = now() from public.safety_notifications n
  where x.notification_id = n.id and n.school_id = d.school_id and n.person_id = d.person_id and n.role = 'Teacher' and x.channel = 'in_app' and x.status = 'sent' and n.created_at > now() - interval '30 days';
 select coalesce(jsonb_agg(q.j order by q.rank, q.detected_at desc), '[]') into v from (
  select jsonb_build_object('id', i.id, 'title', i.title, 'priority', i.priority, 'detected_at', i.detected_at, 'is_simulated', i.is_simulated, 'escalated', i.escalation_level > 0,
    'place', private.safety_place_text(jsonb_build_object('state',i.location_state,'building_name',i.building_name,'floor_name',i.floor_name,'place_name',i.place_name))) j,
   case i.priority when 'critical' then 0 when 'high' then 1 else 2 end rank, i.detected_at
  from public.safety_incidents i where i.school_id = d.school_id and i.kind = 'detection' and i.closed_at is null and i.acknowledged_at is null
   and exists (select 1 from public.safety_notifications n where n.incident_id = i.id and n.role = 'Teacher' and n.person_id = d.person_id)
  order by 2, 3 desc limit 20) q;
 return jsonb_build_object('alerts', v, 'phone_alerts', d.subscription is not null);
end; $$;
create or replace function public.safety_worker_teacher_push(p_token text, p_subscription jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare d public.safety_teacher_devices := private.safety_teacher_device(p_token);
begin
 if d.id is null then return null; end if;
 if p_subscription is null or jsonb_typeof(p_subscription) = 'null' then
  update public.safety_teacher_devices set endpoint = null, subscription = null, expires_at = now() + interval '12 hours' where id = d.id; return false;
 end if;
 if coalesce(p_subscription->'keys'->>'p256dh','') = '' or coalesce(p_subscription->'keys'->>'auth','') = '' then raise exception 'This browser did not give a valid notification address'; end if;
 -- the server will call this address, so only the real browser push services are accepted
 if coalesce(p_subscription->>'endpoint','') !~ '^https://([a-z0-9-]+\.)*(googleapis\.com|mozilla\.com|windows\.com|push\.apple\.com)/' then raise exception 'This browser''s notification service is not supported'; end if;
 -- one phone belongs to the teacher who turned alerts on last
 delete from public.safety_teacher_devices where endpoint = p_subscription->>'endpoint' and id <> d.id;
 update public.safety_teacher_devices set endpoint = p_subscription->>'endpoint', subscription = jsonb_build_object('endpoint',p_subscription->>'endpoint','keys',p_subscription->'keys'), expires_at = now() + interval '90 days' where id = d.id;
 return true;
end; $$;
create or replace function public.safety_worker_teacher_close(p_token text)
returns void language sql security definer set search_path = '' as $$ delete from public.safety_teacher_devices where token_hash = encode(extensions.digest(coalesce(p_token,''),'sha256'),'hex'); $$;

------------------------------------------------------------------------------
-- Teachers as a delivery channel. The rest of these functions is unchanged from 20261224090100.
------------------------------------------------------------------------------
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
   if c in ('in_app','push') and r.role = 'Teacher' then   -- teachers have no Acadamix login: the Teacher Portal is their channel
    if c = 'in_app' and exists (select 1 from public.safety_teacher_devices d where d.school_id = i.school_id and d.person_id = r.person_id and d.expires_at > now()) then v_status := 'sent';
    elsif c = 'in_app' then v_reason := 'This teacher is not signed in to the Teacher Portal';
    elsif i.is_simulated then v_reason := 'Simulation: nothing is sent outside Acadamix';
    elsif exists (select 1 from public.safety_teacher_devices d where d.school_id = i.school_id and d.person_id = r.person_id and d.expires_at > now() and d.subscription is not null) then v_status := 'queued';
    else v_reason := 'This teacher has not turned on phone alerts in the Teacher Portal'; end if;
   elsif c in ('in_app','push') and r.user_id is null then v_reason := 'This person has no Acadamix login';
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
create or replace function public.safety_worker_claim(p_limit integer default 50)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
 with q as (select id from public.safety_deliveries where status = 'queued' and channel in ('push','email') and next_attempt_at <= now() order by next_attempt_at limit least(p_limit,200) for update skip locked),
 u as (update public.safety_deliveries d set status='sending',attempts=attempts+1,updated_at=now() from q where d.id = q.id returning d.*)
 select coalesce(jsonb_agg(jsonb_build_object('id',u.id,'channel',u.channel,'email',case when u.channel = 'email' then u.address end,'attempts',u.attempts,'incident_id',i.id,'title',i.title,'priority',i.priority,'camera_code',i.camera_code,
   'place',private.safety_place_text(jsonb_build_object('state',i.location_state,'building_name',i.building_name,'floor_name',i.floor_name,'place_name',i.place_name)),'detected_at',i.detected_at,'closed',i.closed_at is not null,
   'subscriptions',case when u.channel = 'push' then (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'subscription',s.subscription)),'[]') from (
     select id, subscription from public.safety_push_subscriptions where school_id = u.school_id and user_id = n.user_id
     union all select id, subscription from public.safety_teacher_devices where n.role = 'Teacher' and school_id = u.school_id and person_id = n.person_id and expires_at > now() and subscription is not null) s) end,
   'audience',case when n.role = 'Teacher' then 'teacher' else 'staff' end)),'[]')
  into v from u join public.safety_notifications n on n.id = u.notification_id join public.safety_incidents i on i.id = n.incident_id;
 return v;
end; $$;
create or replace function public.safety_worker_finish(p_id uuid, p_outcome text, p_reason text default null, p_ref text default null, p_dead uuid[] default '{}')
returns void language plpgsql security definer set search_path = '' as $$
begin
 delete from public.safety_push_subscriptions where id = any(p_dead);
 update public.safety_teacher_devices set endpoint = null, subscription = null where id = any(p_dead);
 update public.safety_deliveries set updated_at=now(),provider_ref=coalesce(left(p_ref,200),provider_ref),reason=left(p_reason,200),
  status=case when p_outcome = 'retry' and attempts < 5 then 'queued' when p_outcome in ('sent','not_sent') then p_outcome else 'failed' end,
  next_attempt_at=now()+make_interval(secs=>(20*power(3,attempts-1))::int) where id = p_id and status = 'sending';
end; $$;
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
  'reach',(select jsonb_build_object('staff',count(*),'with_login',count(*) filter (where user_id is not null and role <> 'Teacher'),'teachers',count(*) filter (where role = 'Teacher'),'teachers_in_portal',count(*) filter (where role = 'Teacher' and exists (select 1 from public.safety_teacher_devices td where td.school_id = p_school_id and td.person_id = r.person_id and td.expires_at > now())),'with_phone',count(*) filter (where nullif(btrim(coalesce(phone,'')),'') is not null)) from private.safety_recipients(p_school_id,'critical',0,null) r));
end; $$;
------------------------------------------------------------------------------
-- RADX sees that the module runs and how much of the plan is used, not how many alerts a school had.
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
     'processing_hours',private.sub_used(t.school_id,'safety_processing_hours_month'),'evidence_bytes',private.sub_used(t.school_id,'safety_evidence_bytes')) x
     from public.school_tenants t left join public.safety_school_settings ss on ss.school_id = t.school_id cross join lateral private.safety_plan(t.school_id) p) q));
end; $$;
------------------------------------------------------------------------------
-- Detections: gateway 1.1 brings a picture model. Smoke and fire work without extra files. The altercation estimate was
-- measured on recorded clips: it misses fights and takes some harmless contact for one, so a school switches it on itself.
-- Settings a school already saved stay as they are.
------------------------------------------------------------------------------
update public.safety_categories c set maturity = 'experimental', description = v.d, default_enabled = v.e, default_confidence = v.c, default_persist_seconds = v.p
 from (values
  ('smoke_indicator','Clearly visible smoke that fills a good part of the picture. Small or distant smoke is missed. Not a replacement for a fire alarm.',true,0.80,3),
  ('fire_indicator','Clearly visible flames that fill a good part of the picture. Small or distant fire is missed. Not a replacement for a fire alarm.',true,0.80,2),
  ('physical_altercation','Trial. People in close contact who move and look as in a fight. In tests it missed fights and also reported hugs and play, so it is off until you switch it on.',false,0.70,1),
  ('group_confrontation','Trial. As above, with several people close together. Off until you switch it on.',false,0.70,1),
  ('fall_detected','A person goes from standing to lying down. In tests about 6 in 10 falls were seen, and lying down on purpose was sometimes taken for a fall.',true,0.60,1)) v(k,d,e,c,p)
 where c.category_key = v.k;
-- A practice alert works for a detection that is switched off too: practising does not depend on the camera rules.
do $$ declare d text := pg_get_functiondef('private.safety_ingest(public.safety_cameras,uuid,jsonb,boolean)'::regprocedure); begin
 if position('when not p_sim and not (r->>''is_enabled'')' in d) = 0 then
  if position('when not (r->>''is_enabled'')::boolean then' in d) = 0 then raise exception 'safety_ingest is not the expected version'; end if;
  execute replace(d,'when not (r->>''is_enabled'')::boolean then','when not p_sim and not (r->>''is_enabled'')::boolean then');
 end if;
end $$;
do $$ begin
 if exists (select 1 from pg_extension where extname = 'pg_cron') or to_regnamespace('cron') is not null then
  if not exists (select 1 from cron.job where jobname = 'radx-safety-teacher-cleanup') then
   perform cron.schedule('radx-safety-teacher-cleanup','23 * * * *','delete from public.safety_teacher_devices where expires_at < now()'); end if;
 end if;
end $$;
do $$ declare f record; begin
 for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'private' and p.proname in ('safety_teacher_ok','safety_teacher_device')) or (n.nspname = 'public' and p.proname like 'safety\_worker\_teacher\_%') loop
  execute format('revoke all on function %s from public, anon, authenticated', f.sig);
 end loop;
 for f in select p.oid::regprocedure sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'safety\_worker\_teacher\_%' loop execute format('grant execute on function %s to service_role', f.sig); end loop;
end $$;
