-- Campus Safety AI (1/2): tables, catalogue, plan features and limits, access rules.
--
-- Rules the schema keeps:
--   * No faces, no biometrics, no link from a detection to a student. There is no column for any of them.
--   * Every row carries school_id. Browsers have no direct access to these tables (one exception: a person can read
--     their own notifications, for Realtime). Everything else goes through the checked functions in 2/2.
--   * Camera addresses and passwords are encrypted in the browser for one gateway. The database keeps only the sealed text.
--   * Prices, limits and availability are set in RADX Control Center. This file seeds no price.
-- Safe to run twice. Drops nothing.

------------------------------------------------------------------------------
-- 1. Platform switch and detection catalogue (edited in RADX Control Center)
------------------------------------------------------------------------------
create table if not exists public.safety_platform_settings (
  id boolean primary key default true check (id),
  is_available boolean not null default false,          -- off until RADX releases the module
  gateway_stale_seconds integer not null default 90 check (gateway_stale_seconds between 30 and 3600),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
insert into public.safety_platform_settings(id) values (true) on conflict (id) do nothing;

-- maturity: standard     = person detector plus geometry, works out of the box
--           experimental = rules on movement and posture; expect false alerts
--           needs_model  = the gateway can run it only after a trained model is installed there
create table if not exists public.safety_categories (
  category_key text primary key check (category_key ~ '^[a-z_]{3,40}$'),
  group_key text not null check (group_key in ('movement','incident','security')),
  feature_key text not null,
  name text not null,
  alert_title text not null,
  description text not null default '',
  maturity text not null check (maturity in ('standard','experimental','needs_model')),
  default_enabled boolean not null default false,
  default_priority text not null check (default_priority in ('critical','high','informational')),
  default_confidence numeric(4,3) not null check (default_confidence between 0.05 and 1),
  default_persist_seconds integer not null check (default_persist_seconds between 0 and 3600),
  default_cooldown_seconds integer not null check (default_cooldown_seconds between 10 and 86400),
  default_threshold integer check (default_threshold between 1 and 5000),
  default_from time,
  default_until time,
  is_offered boolean not null default true,
  sort_order integer not null default 0
);
insert into public.safety_categories(category_key,group_key,feature_key,name,alert_title,description,maturity,default_enabled,default_priority,default_confidence,default_persist_seconds,default_cooldown_seconds,default_threshold,default_from,default_until,sort_order) values
 ('restricted_entry','movement','campus_safety.detect_movement','Restricted area entry','Person in a restricted area','A person stands inside a restricted zone drawn on the camera picture.','standard',true,'high',0.55,2,300,null,null,null,1),
 ('after_hours_movement','movement','campus_safety.detect_movement','Movement outside permitted hours','Movement outside school hours','A person is seen during the hours set here.','standard',true,'high',0.60,3,900,null,'20:00','05:30',2),
 ('crowd_gathering','movement','campus_safety.detect_movement','Crowd gathering','Crowd gathering','At least this many people are in view together.','standard',true,'informational',0.50,20,900,25,null,null,3),
 ('unusual_occupancy','movement','campus_safety.detect_movement','Unusual occupancy','Unusual number of people','More people than expected in a room that is normally almost empty at this time.','standard',false,'informational',0.50,60,1800,5,null,null,4),
 ('crowd_movement','movement','campus_safety.detect_movement','Unusual crowd movement','Sudden crowd movement','Several people start to move quickly at the same time.','experimental',false,'high',0.60,2,600,6,null,null,5),
 ('physical_altercation','incident','campus_safety.detect_incident','Possible physical altercation','Possible physical altercation','People in close contact with sudden strong movement, such as pushing, hitting or kicking.','experimental',true,'critical',0.65,2,300,null,null,null,6),
 ('group_confrontation','incident','campus_safety.detect_incident','Possible group confrontation','Possible group confrontation','Several people close together with sudden strong movement.','experimental',true,'critical',0.65,3,300,4,null,null,7),
 ('fall_detected','incident','campus_safety.detect_incident','Possible fall','Possible fall','A person goes from standing to lying down.','experimental',true,'critical',0.60,3,300,null,null,null,8),
 ('assistance_needed','incident','campus_safety.detect_incident','Someone may need help','Someone may need help','A person stays on the ground.','experimental',true,'critical',0.60,15,600,null,null,null,9),
 ('unattended_object','security','campus_safety.detect_security','Unattended object','Unattended object','A bag stays in place with nobody near it.','standard',false,'high',0.55,120,1800,null,null,null,10),
 ('property_damage','security','campus_safety.detect_security','Possible property damage','Possible property damage','Signs of vandalism or damage.','needs_model',false,'high',0.70,3,900,null,null,null,11),
 ('smoke_indicator','security','campus_safety.detect_security','Smoke indicator','Possible smoke','Something that looks like smoke. Not a replacement for a fire alarm.','needs_model',true,'critical',0.60,3,300,null,null,null,12),
 ('fire_indicator','security','campus_safety.detect_security','Fire indicator','Possible fire','Something that looks like fire. Not a replacement for a fire alarm.','needs_model',true,'critical',0.60,2,300,null,null,null,13)
on conflict (category_key) do nothing;

------------------------------------------------------------------------------
-- 2. School settings, access and notification groups
------------------------------------------------------------------------------
create table if not exists public.safety_school_settings (
  school_id text primary key references public.school_tenants(school_id) on update cascade on delete cascade,
  notice_accepted_at timestamptz,                       -- the school confirmed its privacy duties; nothing is processed before that
  notice_accepted_by uuid,
  notice_accepted_name text,
  evidence_enabled boolean not null default true,
  evidence_seconds integer not null default 10 check (evidence_seconds between 4 and 30),
  evidence_retention_days integer not null default 30 check (evidence_retention_days between 1 and 3650),
  incident_retention_days integer not null default 365 check (incident_retention_days between 30 and 3650),
  escalation_minutes integer not null default 5 check (escalation_minutes between 1 and 240),
  max_escalations integer not null default 3 check (max_escalations between 1 and 10),
  simulation_enabled boolean not null default false,
  timezone text not null default 'Asia/Kolkata',
  updated_by uuid,
  updated_at timestamptz not null default now()
);

-- One row per role, or per person (a personal row replaces the role row). No row = the built-in default for the role.
create table if not exists public.safety_access (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  role text,
  user_id uuid references auth.users(id) on delete cascade,
  permissions text[] not null default '{}' check (permissions <@ array['view_overview','view_feeds','register_cameras','edit_locations','configure_detection','view_incidents','view_evidence','acknowledge','confirm','resolve','export_reports','manage_retention']::text[]),
  camera_scope text not null default 'selected' check (camera_scope in ('all','selected')),
  camera_ids uuid[] not null default '{}',
  incident_scope text not null default 'all' check (incident_scope in ('all','assigned')),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  check ((role is null) <> (user_id is null))
);
create unique index if not exists safety_access_role_uq on public.safety_access(school_id, role) where role is not null;
create unique index if not exists safety_access_user_uq on public.safety_access(school_id, user_id) where user_id is not null;

create table if not exists public.safety_groups (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  name text not null check (length(btrim(name)) between 2 and 60),
  roles text[] not null default '{}',
  user_ids uuid[] not null default '{}',
  priorities text[] not null default '{critical,high}' check (priorities <@ array['critical','high','informational']::text[]),
  channels text[] not null default '{in_app,push}' check (channels <@ array['in_app','push','sms','whatsapp','email']::text[]),
  is_escalation boolean not null default false,          -- also used when a critical alert is not acknowledged in time
  is_active boolean not null default true,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  unique (school_id, name)
);

------------------------------------------------------------------------------
-- 3. Gateways, connections, cameras
------------------------------------------------------------------------------
create table if not exists public.safety_gateways (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  name text not null check (length(btrim(name)) between 2 and 60),
  status text not null default 'pending' check (status in ('pending','online','offline','revoked')),
  pairing_code_hash text,
  pairing_expires_at timestamptz,
  token_hash text unique,
  public_key text check (public_key is null or length(public_key) between 200 and 2000),   -- RSA public key (SPKI, base64)
  version text,
  capabilities jsonb not null default '[]'::jsonb check (jsonb_typeof(capabilities) = 'array'),
  engine jsonb not null default '{}'::jsonb,
  last_heartbeat_at timestamptz,
  paired_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, id)
);
create index if not exists safety_gateways_pairing_idx on public.safety_gateways(pairing_code_hash) where pairing_code_hash is not null;

create table if not exists public.safety_connections (
  id uuid primary key default gen_random_uuid(),
  school_id text not null,
  gateway_id uuid not null,
  kind text not null check (kind in ('onvif','rtsp','nvr')),
  label text not null check (length(btrim(label)) between 2 and 60),
  sealed jsonb not null check (sealed ? 'key' and sealed ? 'iv' and sealed ? 'data' and length(sealed::text) < 8000),
  sealed_at timestamptz not null default now(),
  status text not null default 'connecting' check (status in ('connecting','online','offline','error')),
  error_code text,
  last_ok_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, id),
  foreign key (school_id, gateway_id) references public.safety_gateways(school_id, id) on update cascade on delete cascade
);

create table if not exists public.safety_cameras (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  code text not null check (code ~ '^[A-Z0-9][A-Z0-9_-]{1,23}$'),
  name text not null check (length(btrim(name)) between 2 and 60),
  connection_id uuid,
  channel integer check (channel between 1 and 512),
  is_simulated boolean not null default false,          -- a stand-in for development; never has video
  is_enabled boolean not null default true,
  ai_enabled boolean not null default false,
  recording text not null default 'none' check (recording in ('none','external')),   -- external = the school's own recorder keeps footage
  status text not null default 'connecting' check (status in ('online','offline','connecting','error')),
  recording_status text not null default 'unknown' check (recording_status in ('recording','not_recording','unknown')),
  ai_status text not null default 'unavailable' check (ai_status in ('running','off','unavailable')),
  status_code text,
  last_connected_at timestamptz,
  last_heartbeat_at timestamptz,
  config_version integer not null default 1,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, code),
  unique (school_id, id),
  foreign key (school_id, connection_id) references public.safety_connections(school_id, id) on update cascade,
  check (is_simulated or connection_id is not null)
);

-- Position in the school's own School Design (metres on the campus plane, ids from the design).
create table if not exists public.safety_camera_locations (
  camera_id uuid primary key,
  school_id text not null,
  building_id text,
  floor_id text,
  level integer not null default 0 check (level between 0 and 60),
  room_id text,
  place text not null default 'room' check (place in ('room','corridor','staircase','entrance','outdoor','other')),
  place_label text not null default '' check (length(place_label) <= 60),
  x numeric(9,3) not null,
  z numeric(9,3) not null,
  mount_height numeric(5,2) not null default 2.6 check (mount_height between 0.5 and 30),
  rotation numeric(6,2) not null default 0 check (rotation >= 0 and rotation < 360),
  fov numeric(5,1) not null default 90 check (fov between 10 and 360),
  range_m numeric(5,1) not null default 8 check (range_m between 1 and 100),
  design_revision integer,
  placed_by uuid,
  placed_at timestamptz not null default now(),
  foreign key (school_id, camera_id) references public.safety_cameras(school_id, id) on update cascade on delete cascade
);
create index if not exists safety_camera_locations_school_idx on public.safety_camera_locations(school_id);

create table if not exists public.safety_rules (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  camera_id uuid,                                       -- null = whole school
  category_key text not null references public.safety_categories(category_key),
  is_enabled boolean not null,
  priority text not null check (priority in ('critical','high','informational')),
  min_confidence numeric(4,3) not null check (min_confidence between 0.05 and 1),
  persist_seconds integer not null check (persist_seconds between 0 and 3600),
  cooldown_seconds integer not null check (cooldown_seconds between 10 and 86400),
  threshold integer check (threshold between 1 and 5000),
  active_from time,
  active_until time,
  active_days integer[] not null default '{0,1,2,3,4,5,6}' check (active_days <@ array[0,1,2,3,4,5,6]),   -- 0 = Sunday
  group_id uuid references public.safety_groups(id) on delete set null,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  unique nulls not distinct (school_id, camera_id, category_key),
  foreign key (school_id, camera_id) references public.safety_cameras(school_id, id) on update cascade on delete cascade,
  check ((active_from is null) = (active_until is null))
);

create table if not exists public.safety_zones (
  id uuid primary key default gen_random_uuid(),
  school_id text not null,
  camera_id uuid not null,
  name text not null check (length(btrim(name)) between 2 and 60),
  kind text not null check (kind in ('restricted','ignore')),
  polygon jsonb not null check (jsonb_typeof(polygon) = 'array' and jsonb_array_length(polygon) between 3 and 20),   -- [[x,y],...] as 0..1 of the picture
  updated_by uuid,
  updated_at timestamptz not null default now(),
  foreign key (school_id, camera_id) references public.safety_cameras(school_id, id) on update cascade on delete cascade
);
create index if not exists safety_zones_camera_idx on public.safety_zones(school_id, camera_id);

create table if not exists public.safety_commands (
  id uuid primary key default gen_random_uuid(),
  school_id text not null,
  gateway_id uuid not null,
  kind text not null check (kind in ('test_connection')),
  payload jsonb not null,
  status text not null default 'waiting' check (status in ('waiting','sent','done','expired')),
  result jsonb,
  created_by uuid,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  foreign key (school_id, gateway_id) references public.safety_gateways(school_id, id) on update cascade on delete cascade
);
create index if not exists safety_commands_open_idx on public.safety_commands(gateway_id, created_at) where status = 'waiting';

create table if not exists public.safety_camera_health (
  id bigserial primary key,
  school_id text not null,
  camera_id uuid not null,
  status text not null,
  status_code text,
  at timestamptz not null default now(),
  foreign key (school_id, camera_id) references public.safety_cameras(school_id, id) on update cascade on delete cascade
);
create index if not exists safety_camera_health_idx on public.safety_camera_health(school_id, camera_id, at desc);

-- Live view: the newest picture only, overwritten every second and removed when nobody is watching. Unlogged: never in backups.
create table if not exists public.safety_view_sessions (
  id uuid primary key default gen_random_uuid(),
  school_id text not null,
  camera_id uuid not null,
  user_id uuid not null,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  unique (camera_id, user_id),
  foreign key (school_id, camera_id) references public.safety_cameras(school_id, id) on update cascade on delete cascade
);
create unlogged table if not exists public.safety_live_frames (
  camera_id uuid primary key,
  school_id text not null,
  jpeg bytea not null check (octet_length(jpeg) <= 400000),
  taken_at timestamptz not null default now()
);

------------------------------------------------------------------------------
-- 4. Events, incidents, evidence, history
------------------------------------------------------------------------------
create table if not exists public.safety_counters (
  school_id text primary key references public.school_tenants(school_id) on update cascade on delete cascade,
  last_incident integer not null default 0
);
-- kind detection = potential event from a camera; health = camera, recorder or gateway problem
create table if not exists public.safety_incidents (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  incident_no text not null,
  kind text not null default 'detection' check (kind in ('detection','health')),
  camera_id uuid,                                       -- no foreign key: the record outlives a removed camera
  gateway_id uuid,
  camera_code text not null default '',
  camera_name text not null default '',
  building_id text, building_name text,
  floor_id text, level integer, floor_name text,
  room_id text, place_name text,
  location jsonb not null default '{}'::jsonb,           -- x, z, rotation, fov, range at the time
  location_state text not null check (location_state in ('ok','missing','outdated','none')),
  category_key text not null,
  title text not null,
  priority text not null check (priority in ('critical','high','informational')),
  confidence numeric(4,3) check (confidence between 0 and 1),
  detected_at timestamptz not null,
  received_at timestamptz not null default now(),
  last_event_at timestamptz not null,
  event_count integer not null default 1,
  status text not null default 'new' check (status in ('new','awaiting_review','acknowledged','under_investigation','confirmed','false_alert','resolved','escalated')),
  assigned_to uuid,
  acknowledged_at timestamptz, acknowledged_by uuid,
  confirmed_at timestamptz, confirmed_by uuid,
  resolution_notes text,
  closed_at timestamptz, closed_by uuid,
  escalation_level integer not null default 0,
  next_escalation_at timestamptz,
  is_simulated boolean not null default false,
  unique (school_id, incident_no),
  unique (school_id, id)
);
create index if not exists safety_incidents_school_idx on public.safety_incidents(school_id, detected_at desc);
create index if not exists safety_incidents_open_idx on public.safety_incidents(school_id, priority) where closed_at is null;
create index if not exists safety_incidents_merge_idx on public.safety_incidents(camera_id, category_key, last_event_at desc);
create index if not exists safety_incidents_escalate_idx on public.safety_incidents(next_escalation_at) where next_escalation_at is not null;

create table if not exists public.safety_events (
  id bigserial primary key,
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  gateway_id uuid,
  camera_id uuid not null,
  event_uid text not null check (length(event_uid) between 8 and 80),
  category_key text not null,
  confidence numeric(4,3) not null,
  persisted_seconds numeric(8,1) not null default 0,
  detected_at timestamptz not null,
  received_at timestamptz not null default now(),
  detector text,
  outcome text not null,                                -- incident, merged, or why it was not raised
  incident_id uuid,
  is_simulated boolean not null default false,
  unique (camera_id, event_uid)
);
create index if not exists safety_events_school_idx on public.safety_events(school_id, received_at desc);

create table if not exists public.safety_evidence (
  id uuid primary key default gen_random_uuid(),
  school_id text not null,
  incident_id uuid not null,
  storage_path text not null unique,
  mime text not null check (mime in ('image/jpeg','video/mp4')),
  bytes bigint not null check (bytes between 1 and 26214400),
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  status text not null default 'uploading' check (status in ('uploading','stored','deleted')),
  captured_at timestamptz not null default now(),
  expires_at timestamptz not null,
  deleted_at timestamptz,
  foreign key (school_id, incident_id) references public.safety_incidents(school_id, id) on update cascade on delete cascade
);
create index if not exists safety_evidence_incident_idx on public.safety_evidence(incident_id);
create index if not exists safety_evidence_expiry_idx on public.safety_evidence(expires_at) where status <> 'deleted';

-- Permanent history: every incident step, every look at live video or evidence, every export.
create table if not exists public.safety_log (
  id bigserial primary key,
  school_id text not null,
  incident_id uuid,
  camera_id uuid,
  actor_id uuid,
  actor_name text not null default 'Acadamix',
  actor_role text,
  action text not null,
  from_status text,
  to_status text,
  note text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists safety_log_school_idx on public.safety_log(school_id, created_at desc);
create index if not exists safety_log_incident_idx on public.safety_log(incident_id, id) where incident_id is not null;
create or replace function private.safety_block_changes()
returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'The safety history cannot be changed or deleted' using errcode = '23514'; end; $$;
create or replace trigger safety_log_immutable before update or delete on public.safety_log for each row execute function private.safety_block_changes();

------------------------------------------------------------------------------
-- 5. Notifications
------------------------------------------------------------------------------
create table if not exists public.safety_notifications (
  id uuid primary key default gen_random_uuid(),
  school_id text not null,
  incident_id uuid not null,
  stage integer not null default 0,                      -- 0 = first alert, 1.. = escalations
  user_id uuid,
  person_id text,
  recipient_key text not null,
  recipient_name text not null default '',
  role text not null default '',
  created_at timestamptz not null default now(),
  unique (incident_id, stage, recipient_key),
  foreign key (school_id, incident_id) references public.safety_incidents(school_id, id) on update cascade on delete cascade
);
create index if not exists safety_notifications_user_idx on public.safety_notifications(user_id, created_at desc) where user_id is not null;

-- sent = the provider accepted it. delivered = the provider, or the person's own browser, confirmed it. Never assumed.
create table if not exists public.safety_deliveries (
  id uuid primary key default gen_random_uuid(),
  school_id text not null,
  notification_id uuid not null references public.safety_notifications(id) on delete cascade,
  channel text not null check (channel in ('in_app','push','sms','whatsapp','email')),
  address text,                                          -- phone or email; never shown in full to staff
  status text not null check (status in ('queued','sending','sent','delivered','failed','not_sent')),
  reason text,
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  provider_ref text,
  updated_at timestamptz not null default now(),
  unique (notification_id, channel)
);
create index if not exists safety_deliveries_queue_idx on public.safety_deliveries(next_attempt_at) where status in ('queued','sending');
create index if not exists safety_deliveries_ref_idx on public.safety_deliveries(provider_ref) where provider_ref is not null;

create table if not exists public.safety_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and length(endpoint) < 1000),
  subscription jsonb not null check (length(subscription::text) < 4000),
  created_at timestamptz not null default now()
);
create index if not exists safety_push_user_idx on public.safety_push_subscriptions(school_id, user_id);

create table if not exists public.safety_usage (
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  day date not null,
  processing_seconds bigint not null default 0,
  events integer not null default 0,
  primary key (school_id, day)
);

------------------------------------------------------------------------------
-- 6. No direct access from browsers
------------------------------------------------------------------------------
do $$ declare t text; begin
 foreach t in array array['safety_platform_settings','safety_categories','safety_school_settings','safety_access','safety_groups','safety_gateways','safety_connections',
  'safety_cameras','safety_camera_locations','safety_rules','safety_zones','safety_commands','safety_camera_health','safety_view_sessions','safety_live_frames','safety_counters',
  'safety_incidents','safety_events','safety_evidence','safety_log','safety_notifications','safety_deliveries','safety_push_subscriptions','safety_usage'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on public.%I from anon, authenticated', t);
  execute format('grant select, insert, update, delete on public.%I to service_role', t);
 end loop;
end $$;
grant usage, select on all sequences in schema public to service_role;
-- A new row here is the Realtime signal that makes the warning appear at once. It holds ids only, no alert details.
grant select on public.safety_notifications to authenticated;
do $$ begin
 if not exists (select 1 from pg_policies where tablename = 'safety_notifications' and policyname = 'Own safety notifications') then
  create policy "Own safety notifications" on public.safety_notifications for select to authenticated using (user_id = (select auth.uid()));
 end if;
 if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'safety_notifications') then
  alter publication supabase_realtime add table public.safety_notifications;
 end if;
end $$;
-- Private bucket. No storage policy mentions it, so browsers can neither read, list nor upload.
insert into storage.buckets(id, name, public, file_size_limit) values ('safety-evidence','safety-evidence',false,26214400) on conflict (id) do nothing;

------------------------------------------------------------------------------
-- 7. Plan features, limits and add-ons (values are edited in RADX Control Center)
------------------------------------------------------------------------------
insert into public.subscription_modules(module_key, name, sort_order) values ('campus_safety','Campus Safety AI',16) on conflict (module_key) do nothing;
insert into public.subscription_feature_catalog(feature_key, module_key, name, description, enforcement, sort_order) values
 ('campus_safety.monitoring','campus_safety','Campus Safety and CCTV','Cameras, live view, camera placement, camera health, incidents and staff alerts','server',201),
 ('campus_safety.detect_movement','campus_safety','AI detection: people and movement','Restricted areas, movement outside hours and crowds','server',202),
 ('campus_safety.detect_incident','campus_safety','AI detection: physical safety','Possible altercations and falls','server',203),
 ('campus_safety.detect_security','campus_safety','AI detection: campus security','Unattended objects, and smoke, fire or damage when a model is installed','server',204),
 ('campus_safety.reports','campus_safety','Safety analytics and reports','Trends and report downloads','server',205)
on conflict (feature_key) do nothing;
insert into public.subscription_limit_catalog(limit_key, name, description, unit, enforcement, sort_order) values
 ('safety_cameras','CCTV cameras','Cameras registered in Campus Safety','count','server',20),
 ('safety_processing_hours_month','AI video hours per month','Hours of camera video checked by AI per calendar month, India time','count','server',21),
 ('safety_evidence_bytes','Safety evidence storage','Pictures and clips kept with incidents','bytes','server',22),
 ('safety_retention_days','Evidence kept for (days)','Longest time a school may keep evidence','count','server',23)
on conflict (limit_key) do nothing;
-- Drafts without a price: RADX sets the price and publishes them.
do $$ declare p record; v_a uuid; v_v uuid; begin
 for p in select * from (values
  ('CAMPUS_SAFETY','Campus Safety AI','Adds Campus Safety and CCTV to a plan that does not include it.','{"safety_cameras":8,"safety_processing_hours_month":2000,"safety_evidence_bytes":5368709120,"safety_retention_days":30}'::jsonb,
    '{campus_safety.monitoring,campus_safety.detect_movement,campus_safety.detect_incident,campus_safety.detect_security,campus_safety.reports}'::text[],1,60),
  ('SAFETY_CAMERAS','Additional CCTV cameras','Four more cameras.','{"safety_cameras":4}','{}',50,61),
  ('SAFETY_PROCESSING','Additional AI video hours','1,000 more hours of AI video checks a month.','{"safety_processing_hours_month":1000}','{}',50,62)
 ) as x(code,name,descr,limits,feats,maxq,ord) loop
  if not exists (select 1 from public.subscription_addons where code = p.code) then
   insert into public.subscription_addons(code, status, sort_order) values (p.code, 'draft', p.ord) returning id into v_a;
   insert into public.subscription_addon_versions(addon_id, version_no, name, description, monthly_price_paise, max_quantity, grant_limits, grant_features)
    values (v_a, 1, p.name, p.descr, null, p.maxq, p.limits, p.feats) returning id into v_v;
   update public.subscription_addons set current_version_id = v_v where id = v_a;
  end if;
 end loop;
end $$;
insert into public.platform_permissions(code, module, description, is_sensitive) values
 ('safety.read','Campus Safety','See which schools use Campus Safety, their usage and gateway health. No footage or incident details.',false),
 ('safety.manage','Campus Safety','Release the module and choose which detections are offered',true)
on conflict (code) do nothing;
insert into public.platform_role_permissions(role_code, permission_code) values
 ('platform_admin','safety.read'),('platform_admin','safety.manage'),('technical_admin','safety.read'),('billing_admin','safety.read')
on conflict do nothing;
