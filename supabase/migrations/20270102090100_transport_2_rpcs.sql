-- Transport 2.0, part 2: what the portal, bus devices and parents may ask.
begin;

/** An error the edge function passes on with this HTTP status. */
create or replace function private.tp_fail(p_status integer, p_message text)
returns void language plpgsql set search_path = '' as $$ begin raise exception '%', p_message using errcode = 'TP'||p_status; end; $$;
create or replace function private.tp_sha(p text)
returns text language sql immutable set search_path = '' as $$ select encode(extensions.digest(p, 'sha256'), 'hex'); $$;
/** School open, and live tracking part of its plan. */
create or replace function private.tp_need_school(p_school_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare e jsonb;
begin
 if not exists (select 1 from public.school_tenants where school_id = p_school_id) then perform private.tp_fail(404, 'This school was not found.'); end if;
 if private.school_is_suspended(p_school_id) then perform private.tp_fail(403, 'This service is paused for the school. Please ask the school office.'); end if;
 e := private.sub_entitlements_tx(p_school_id);
 if e->>'enforcement' is distinct from 'monitor' and private.sub_feature_block(e, 'transport.live_tracking') is not null then perform private.tp_fail(403, 'Live bus tracking is not switched on for this school. Please ask the school office.'); end if;
end; $$;
create or replace function private.tp_school_json(p_school_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('id', school_id, 'name', school_name, 'logo_path', school_logo_path, 'logo_url', school_logo_url, 'city', city_town) from public.school_tenants where school_id = p_school_id;
$$;
create or replace function private.tp_trip_json(t public.transport_trips)
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('id', t.id, 'direction', t.direction, 'date', t.trip_date, 'status', t.status, 'route', t.route_name, 'started_at', t.started_at, 'ended_at', t.ended_at, 'end_reason', t.end_reason,
  'delay_minutes', t.delay_minutes, 'gps_lost', t.gps_lost, 'deviating', t.deviating,
  'stops', coalesce((select jsonb_agg(jsonb_build_object('key', s.stop_key, 'name', s.name, 'lat', s.lat, 'lng', s.lng, 'planned_at', s.planned_at, 'arrived_at', s.arrived_at, 'departed_at', s.departed_at, 'passed', s.passed,
     'eta', case when t.eta_at > now() - interval '3 minutes' then s.eta end, 'basis', case when t.eta_at > now() - interval '3 minutes' then s.eta_basis end) order by s.seq) from public.transport_trip_stops s where s.trip_id = t.id), '[]'))
 where t.id is not null;
$$;
/** The next planned trip of a bus within a week. */
create or replace function private.tp_next_trip(p_bus_id uuid, p_tz text)
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('direction', x.direction, 'at', (d.day + x.start_time) at time zone p_tz, 'end_at', (d.day + x.end_time) at time zone p_tz)
 from public.transport_trip_schedules x cross join (select (now() at time zone p_tz)::date + g as day from generate_series(0, 7) g) d
 where x.bus_id = p_bus_id and extract(isodow from d.day)::smallint = any(x.weekdays) and (d.day + x.end_time) at time zone p_tz > now()
  and not exists (select 1 from public.transport_trips o where o.schedule_id = x.id and o.trip_date = d.day) order by d.day, x.start_time limit 1;
$$;

-- ---------------------------------------------------------------------
-- Portal: Bus Devices
-- ---------------------------------------------------------------------
create or replace function private.tp_need_page(p_school_id text, p_page text)
returns void language plpgsql security definer set search_path = '' as $$
begin
 if (select auth.uid()) is null or not private.has_page(p_school_id, array[p_page]) then raise exception 'You cannot open % for this school', p_page using errcode = '42501'; end if;
 perform private.sub_require_feature(p_school_id, 'transport.live_tracking');
end; $$;

create or replace function public.transport_devices_overview(p_school_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare cfg public.transport_settings;
begin
 perform private.tp_need_page(p_school_id, 'Bus Devices');
 cfg := private.tp_settings(p_school_id);
 return jsonb_build_object('now', now(), 'settings', to_jsonb(cfg) - 'school_id' - 'qr_token' - 'updated_at',
  'buses', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'registration', b.registration_number, 'number', b.bus_number, 'status', b.status, 'route_id', b.route_id, 'route', r.route_name,
    'driver', (select p.full_name from public.school_people p where p.school_id = b.school_id and p.person_id = b.driver_person_id),
    'stops', (select count(*) from public.school_transport_stops s where s.route_id = b.route_id), 'placed', (select count(*) from public.school_transport_stops s where s.route_id = b.route_id and s.latitude is not null),
    'paths', (select coalesce(jsonb_agg(p.direction), '[]') from public.transport_route_paths p where p.route_id = b.route_id),
    'tracker', (select jsonb_build_object('provider', g.provider_name, 'status', g.status, 'last_seen_at', g.last_seen_at) from public.school_bus_gps_devices g where g.school_id = b.school_id and g.bus_id = b.id and g.protocol_type <> 'radx_phone'),
    'device', (select to_jsonb(d) - 'token_hash' - 'school_id' - 'bus_id' - 'gps_device_id' from public.transport_devices d where d.bus_id = b.id and d.status = 'active'),
    'past', (select coalesce(jsonb_agg(jsonb_build_object('model', q.model, 'status', q.status, 'activated_at', q.activated_at, 'ended_at', q.ended_at, 'reason', q.end_reason) order by q.ended_at desc), '[]') from (select * from public.transport_devices d where d.bus_id = b.id and d.status <> 'active' order by d.ended_at desc limit 5) q),
    'code', (select jsonb_build_object('expires_at', c.expires_at, 'replaces', c.replaces) from public.transport_device_codes c where c.bus_id = b.id and c.used_at is null and c.cancelled_at is null and c.expires_at > now() order by c.created_at desc limit 1),
    'trip', (select private.tp_trip_json(t) from public.transport_trips t where t.bus_id = b.id and t.status = 'running'),
    'schedules', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'direction', x.direction, 'start', to_char(x.start_time, 'HH24:MI'), 'end', to_char(x.end_time, 'HH24:MI'), 'weekdays', x.weekdays) order by x.start_time), '[]') from public.transport_trip_schedules x where x.bus_id = b.id)
   ) order by b.registration_number) from public.school_transport_buses b join public.school_transport_routes r on r.id = b.route_id where b.school_id = p_school_id), '[]'),
  'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'bus_id', e.bus_id, 'kind', e.kind, 'at', e.at, 'detail', e.detail) order by e.at desc) from (select * from public.transport_events where school_id = p_school_id and kind in ('deviation','deviation_over','gps_lost','gps_back','delayed','not_started','device') and at > now() - interval '7 days' order by at desc limit 60) e), '[]'));
end; $$;

create or replace function public.transport_bus_trips(p_school_id text, p_bus_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
 perform private.tp_need_page(p_school_id, 'Bus Devices');
 return coalesce((select jsonb_agg(private.tp_trip_json(t) order by t.started_at desc) from (select * from public.transport_trips where school_id = p_school_id and bus_id = p_bus_id order by started_at desc limit 40) t), '[]');
end; $$;

create or replace function public.transport_create_device_code(p_school_id text, p_bus_id uuid, p_replace boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_code text := encode(extensions.gen_random_bytes(32), 'hex'); b public.school_transport_buses; v_until timestamptz := now() + interval '24 hours';
begin
 perform private.tp_need_page(p_school_id, 'Bus Devices');
 select * into b from public.school_transport_buses where school_id = p_school_id and id = p_bus_id for update;
 if not found then raise exception 'This bus was not found'; end if;
 if exists (select 1 from public.school_bus_gps_devices where school_id = p_school_id and bus_id = p_bus_id and protocol_type <> 'radx_phone' and status <> 'inactive') then
  raise exception 'This bus already has a fitted GPS tracker. Switch it off under Settings, Connectors, GPS trackers first.'; end if;
 if not p_replace and exists (select 1 from public.transport_devices where bus_id = p_bus_id and status = 'active') then raise exception 'This bus already has a device. Use Replace device.'; end if;
 update public.transport_device_codes set cancelled_at = now() where bus_id = p_bus_id and used_at is null and cancelled_at is null;
 insert into public.transport_device_codes(school_id, bus_id, code_hash, replaces, expires_at, created_by) values (p_school_id, p_bus_id, private.tp_sha(v_code), p_replace, v_until, (select auth.uid()));
 perform private.write_audit(p_school_id, 'bus_device.code_created', 'Transport', 'bus', p_bus_id::text, jsonb_build_object('bus', b.registration_number, 'replace', p_replace));
 return jsonb_build_object('code', v_code, 'expires_at', v_until);
end; $$;

create or replace function private.tp_end_device(d public.transport_devices, p_status text, p_by uuid, p_reason text)
returns void language sql security definer set search_path = '' as $$
 update public.transport_devices set status = p_status, ended_at = now(), ended_by = p_by, end_reason = p_reason where id = d.id;
 update public.school_bus_gps_devices set status = 'inactive', updated_at = now() where id = d.gps_device_id;
$$;
create or replace function public.transport_revoke_device(p_school_id text, p_bus_id uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.transport_devices;
begin
 perform private.tp_need_page(p_school_id, 'Bus Devices');
 update public.transport_device_codes set cancelled_at = now() where school_id = p_school_id and bus_id = p_bus_id and used_at is null and cancelled_at is null;
 select * into d from public.transport_devices where school_id = p_school_id and bus_id = p_bus_id and status = 'active' for update;
 if not found then raise exception 'This bus has no active device'; end if;
 perform private.tp_end_device(d, 'revoked', (select auth.uid()), nullif(left(btrim(p_reason), 200), ''));
 insert into public.transport_events(school_id, bus_id, kind, at, detail) values (p_school_id, p_bus_id, 'device', now(), '{"change":"revoked"}');
 perform private.write_audit(p_school_id, 'bus_device.revoked', 'Transport', 'bus', p_bus_id::text, jsonb_build_object('device', d.model));
end; $$;

create or replace function public.transport_save_settings(p_school_id text, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
 perform private.tp_need_page(p_school_id, 'Bus Devices'); perform private.tp_settings(p_school_id);
 update public.transport_settings s set moving_seconds = coalesce((p->>'moving_seconds')::int, s.moving_seconds), idle_seconds = coalesce((p->>'idle_seconds')::int, s.idle_seconds), stop_radius_m = coalesce((p->>'stop_radius_m')::int, s.stop_radius_m),
  deviation_m = coalesce((p->>'deviation_m')::int, s.deviation_m), delay_minutes = coalesce((p->>'delay_minutes')::int, s.delay_minutes), gps_lost_minutes = coalesce((p->>'gps_lost_minutes')::int, s.gps_lost_minutes), near_minutes = coalesce((p->>'near_minutes')::int, s.near_minutes),
  share_driver_phone = coalesce((p->>'share_driver_phone')::boolean, s.share_driver_phone), school_lat = case when p ? 'school_lat' then (p->>'school_lat')::numeric else s.school_lat end, school_lng = case when p ? 'school_lng' then (p->>'school_lng')::numeric else s.school_lng end, updated_at = now()
 where school_id = p_school_id;
 if p ? 'school_lat' then delete from public.transport_route_paths where school_id = p_school_id; end if;
 perform private.write_audit(p_school_id, 'transport.settings_changed', 'Transport', 'transport_settings', p_school_id, p);
exception when check_violation then raise exception 'One of these values is outside its allowed range'; end; $$;

create or replace function public.transport_save_schedules(p_school_id text, p_bus_id uuid, p_rows jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare x jsonb; keep uuid[] := '{}'; v uuid;
begin
 perform private.tp_need_page(p_school_id, 'Bus Devices');
 if not exists (select 1 from public.school_transport_buses where school_id = p_school_id and id = p_bus_id) then raise exception 'This bus was not found'; end if;
 if jsonb_array_length(p_rows) > 10 then raise exception 'A bus can have up to 10 planned trips'; end if;
 delete from public.transport_trip_schedules where bus_id = p_bus_id and not (id::text = any(select e->>'id' from jsonb_array_elements(p_rows) e where e->>'id' is not null));
 for x in select * from jsonb_array_elements(p_rows) loop
  if nullif(x->>'id', '') is not null then
   update public.transport_trip_schedules set direction = x->>'direction', start_time = (x->>'start')::time, end_time = (x->>'end')::time, weekdays = array(select jsonb_array_elements_text(x->'weekdays')::smallint order by 1) where id = (x->>'id')::uuid and bus_id = p_bus_id;
  else
   insert into public.transport_trip_schedules(school_id, bus_id, direction, start_time, end_time, weekdays) values (p_school_id, p_bus_id, x->>'direction', (x->>'start')::time, (x->>'end')::time, array(select jsonb_array_elements_text(x->'weekdays')::smallint order by 1));
  end if;
 end loop;
 perform private.write_audit(p_school_id, 'transport.timetable_changed', 'Transport', 'bus', p_bus_id::text, jsonb_build_object('trips', jsonb_array_length(p_rows)));
exception when check_violation then raise exception 'Each trip needs an end after its start and at least one day'; when unique_violation then raise exception 'Two trips have the same direction and start'; end; $$;

/** The next complete trip teaches the road again. */
create or replace function public.transport_forget_path(p_school_id text, p_route_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
 perform private.tp_need_page(p_school_id, 'Bus Devices');
 delete from public.transport_route_paths where school_id = p_school_id and route_id = p_route_id;
end; $$;

-- ---------------------------------------------------------------------
-- Portal: Parent Access
-- ---------------------------------------------------------------------
create or replace function public.transport_parents_overview(p_school_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
 perform private.tp_need_page(p_school_id, 'Parent Access');
 return jsonb_build_object('now', now(), 'qr_token', (private.tp_settings(p_school_id)).qr_token,
  'students', coalesce((select jsonb_agg(jsonb_build_object('id', s.person_id, 'name', s.full_name, 'standard', private.student_standard(s.details), 'section', s.details->>'section', 'route_id', a.route_id, 'route', r.route_name, 'bus_id', b.id, 'bus', private.tp_bus_label(b),
     'stop', (select x.stop_name from public.school_transport_stops x where x.id = a.pickup_stop_id), 'contacts', (select coalesce(jsonb_agg(jsonb_build_object('relation', c.relation, 'name', c.name, 'phone', c.phone)), '[]') from private.tp_contacts(s.details) c)) order by s.full_name)
    from public.school_transport_allotments a join public.school_people s on s.school_id = a.school_id and s.person_id = a.student_person_id and private.sub_person_counts(s.details)
    join public.school_transport_buses b on b.id = a.bus_id join public.school_transport_routes r on r.id = a.route_id where a.school_id = p_school_id and a.status = 'active'), '[]'),
  'parents', coalesce((select jsonb_agg(jsonb_build_object('phone', p.phone, 'status', p.status, 'activated_at', p.activated_at, 'last_seen_at', p.last_seen_at, 'devices', (select count(*) from public.transport_parent_sessions x where x.parent_id = p.id and x.expires_at > now()),
     'code_until', (select c.expires_at from public.transport_parent_codes c where c.parent_id = p.id and c.used_at is null and c.cancelled_at is null and c.expires_at > now()))) from public.transport_parents p where p.school_id = p_school_id), '[]'));
end; $$;

/** One-time codes, shown once. A new code replaces the last one. An active parent keeps the password until the code is used. */
create or replace function public.transport_create_parent_codes(p_school_id text, p_phones text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_phone text; v_code text; v_parent uuid; v_until timestamptz := now() + interval '14 days'; out_rows jsonb := '[]'; bytes bytea; letters constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
begin
 perform private.tp_need_page(p_school_id, 'Parent Access');
 if coalesce(cardinality(p_phones), 0) not between 1 and 50 then raise exception 'Choose between 1 and 50 parents'; end if;
 for v_phone in select distinct unnest(p_phones) loop
  if not exists (select 1 from private.tp_children(p_school_id, v_phone) s join public.school_transport_allotments a on a.school_id = s.school_id and a.student_person_id = s.person_id and a.status = 'active') then raise exception '% belongs to no student who travels by bus', v_phone; end if;
  bytes := extensions.gen_random_bytes(8); v_code := '';
  for i in 0..7 loop v_code := v_code||substr(letters, 1 + get_byte(bytes, i) % 32, 1); end loop;     -- 32 letters, so every one is equally likely
  insert into public.transport_parents(school_id, phone) values (p_school_id, v_phone) on conflict (school_id, phone) do update set failed = 0, locked_until = null returning id into v_parent;
  update public.transport_parent_codes set cancelled_at = now() where parent_id = v_parent and used_at is null and cancelled_at is null;
  insert into public.transport_parent_codes(parent_id, code_hash, expires_at, created_by) values (v_parent, extensions.crypt(v_code, extensions.gen_salt('bf', 7)), v_until, (select auth.uid()));
  out_rows := out_rows||jsonb_build_object('phone', v_phone, 'code', left(v_code, 4)||'-'||right(v_code, 4), 'expires_at', v_until);
 end loop;
 perform private.write_audit(p_school_id, 'parent_access.codes_created', 'Transport', 'parent', null, jsonb_build_object('count', jsonb_array_length(out_rows)));
 return out_rows;
end; $$;

create or replace function public.transport_revoke_parent(p_school_id text, p_phone text)
returns void language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
 perform private.tp_need_page(p_school_id, 'Parent Access');
 update public.transport_parents set status = 'revoked', password_hash = null where school_id = p_school_id and phone = p_phone returning id into v;
 if v is null then raise exception 'This parent has no access yet'; end if;
 delete from public.transport_parent_sessions where parent_id = v;
 update public.transport_parent_codes set cancelled_at = now() where parent_id = v and used_at is null and cancelled_at is null;
 perform private.write_audit(p_school_id, 'parent_access.revoked', 'Transport', 'parent', v::text, '{}');
end; $$;

/** Makes a new school QR code. Printed copies of the old one stop working; parents who are signed in are not affected. */
create or replace function public.transport_new_school_qr(p_school_id text)
returns text language plpgsql security definer set search_path = '' as $$
declare v text;
begin
 perform private.tp_need_page(p_school_id, 'Parent Access'); perform private.tp_settings(p_school_id);
 update public.transport_settings set qr_token = encode(extensions.gen_random_bytes(18), 'hex'), updated_at = now() where school_id = p_school_id returning qr_token into v;
 perform private.write_audit(p_school_id, 'parent_access.qr_changed', 'Transport', 'transport_settings', p_school_id, '{}');
 return v;
end; $$;

-- ---------------------------------------------------------------------
-- Everything below is called only by the transport-api edge function
-- ---------------------------------------------------------------------
create or replace function public.transport_api_rate(p_key text, p_max integer, p_seconds integer)
returns boolean language sql security definer set search_path = '' as $$
 insert into public.transport_rate_limits(key, slot) values (p_key, to_timestamp(floor(extract(epoch from now()) / p_seconds) * p_seconds))
 on conflict (key, slot) do update set hits = public.transport_rate_limits.hits + 1 returning hits <= p_max;
$$;

create or replace function private.tp_code(p_code_hash text)
returns public.transport_device_codes language plpgsql security definer set search_path = '' as $$
declare c public.transport_device_codes;
begin
 select * into c from public.transport_device_codes where code_hash = p_code_hash for update;
 if not found or c.cancelled_at is not null then perform private.tp_fail(404, 'This activation code is not valid. Ask the school office for a new one.'); end if;
 if c.used_at is not null then perform private.tp_fail(410, 'This activation code has already been used. Ask the school office for a new one.'); end if;
 if c.expires_at < now() then perform private.tp_fail(410, 'This activation code has expired. Ask the school office for a new one.'); end if;
 perform private.tp_need_school(c.school_id);
 return c;
end; $$;
create or replace function public.transport_api_device_peek(p_code_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.transport_device_codes := private.tp_code(p_code_hash); b public.school_transport_buses;
begin
 select * into b from public.school_transport_buses where id = c.bus_id;
 return jsonb_build_object('school', private.tp_school_json(c.school_id), 'replaces', c.replaces, 'bus', jsonb_build_object('number', b.bus_number, 'registration', b.registration_number, 'route', (select route_name from public.school_transport_routes where id = b.route_id)));
end; $$;

create or replace function public.transport_api_device_activate(p_code_hash text, p_token_hash text, p_info jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.transport_device_codes := private.tp_code(p_code_hash); d public.transport_devices; g public.school_bus_gps_devices; v_id uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended('transport:'||c.bus_id::text, 0));
 select * into d from public.transport_devices where bus_id = c.bus_id and status = 'active' for update;
 if found then
  if not c.replaces then perform private.tp_fail(409, 'This bus already has a device. Ask the school office for a replacement code.'); end if;
  perform private.tp_end_device(d, 'replaced', c.created_by, 'Replaced by another device');
 end if;
 select * into g from public.school_bus_gps_devices where school_id = c.school_id and bus_id = c.bus_id for update;
 if g.id is null then
  insert into public.school_bus_gps_devices(school_id, bus_id, provider_name, model_name, device_imei, protocol_type, integration_mode, status, created_by)
  values (c.school_id, c.bus_id, 'RADX Bus Device', left(p_info->>'model', 80), '9'||lpad((('x'||encode(extensions.gen_random_bytes(6), 'hex'))::bit(48)::bigint % 100000000000000)::text, 14, '0'), 'radx_phone', 'radx_app', 'pending', c.created_by) returning * into g;
 elsif g.protocol_type <> 'radx_phone' and g.status <> 'inactive' then perform private.tp_fail(409, 'This bus has a fitted GPS tracker. The school office must switch it off first.');
 else
  -- the same row is used again, so the movement history of the bus stays in one piece
  update public.school_bus_gps_devices set provider_name = 'RADX Bus Device', model_name = left(p_info->>'model', 80), protocol_type = 'radx_phone', integration_mode = 'radx_app', ingest_token_hash = null, status = 'pending', last_error = null, last_error_at = null, updated_at = now() where id = g.id;
 end if;
 insert into public.transport_devices(school_id, bus_id, gps_device_id, token_hash, platform, model, app_version) values (c.school_id, c.bus_id, g.id, p_token_hash, left(p_info->>'platform', 40), left(p_info->>'model', 80), left(p_info->>'version', 40)) returning id into v_id;
 update public.transport_device_codes set used_at = now() where id = c.id;
 insert into public.transport_events(school_id, bus_id, kind, at, detail) values (c.school_id, c.bus_id, 'device', now(), jsonb_build_object('change', case when d.id is null then 'activated' else 'replaced' end));
 perform private.write_audit(c.school_id, case when d.id is null then 'bus_device.activated' else 'bus_device.replaced' end, 'Transport', 'bus', c.bus_id::text, jsonb_build_object('device', left(p_info->>'model', 80), 'device_id', v_id));
end; $$;

create or replace function private.tp_device(p_token_hash text)
returns public.transport_devices language plpgsql stable security definer set search_path = '' as $$
declare d public.transport_devices;
begin
 select * into d from public.transport_devices where token_hash = p_token_hash;
 if not found then perform private.tp_fail(401, 'This device is not registered.'); end if;
 if d.status <> 'active' then perform private.tp_fail(401, case d.status when 'replaced' then 'Another device has taken over this bus.' else 'The school office has switched this device off.' end); end if;
 return d;
end; $$;
create or replace function public.transport_api_device_state(p_token_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare d public.transport_devices := private.tp_device(p_token_hash); b public.school_transport_buses; r public.school_transport_routes; cfg public.transport_settings := private.tp_settings(d.school_id);
begin
 perform private.tp_need_school(d.school_id);
 select * into b from public.school_transport_buses where id = d.bus_id; select * into r from public.school_transport_routes where id = b.route_id;
 return jsonb_build_object('now', now(), 'school', private.tp_school_json(d.school_id),
  'bus', jsonb_build_object('number', b.bus_number, 'registration', b.registration_number, 'status', b.status, 'capacity', b.capacity, 'students', (select count(*) from public.school_transport_allotments a where a.bus_id = b.id and a.status = 'active')),
  'driver', (select jsonb_build_object('name', full_name, 'phone', coalesce(nullif(details->>'phone', ''), details->>'mobile')) from public.school_people where school_id = b.school_id and person_id = b.driver_person_id),
  'cleaner', (select jsonb_build_object('name', full_name, 'phone', coalesce(nullif(details->>'phone', ''), details->>'mobile')) from public.school_people where school_id = b.school_id and person_id = b.cleaner_person_id),
  'route', jsonb_build_object('name', r.route_name, 'start', r.start_point, 'end', r.end_point, 'stops', (select coalesce(jsonb_agg(jsonb_build_object('name', s.stop_name, 'pickup', s.pickup_time, 'drop', s.drop_time, 'placed', s.latitude is not null) order by s.stop_order), '[]') from public.school_transport_stops s where s.route_id = r.id)),
  'device', jsonb_build_object('activated_at', d.activated_at, 'last_sync_at', d.last_sync_at, 'last_fix_at', d.last_fix_at), 'config', jsonb_build_object('moving_seconds', cfg.moving_seconds, 'idle_seconds', cfg.idle_seconds),
  'trip', (select private.tp_trip_json(t) from public.transport_trips t where t.bus_id = b.id and t.status = 'running'),
  'last_trip', (select private.tp_trip_json(t) - 'stops' from public.transport_trips t where t.bus_id = b.id and t.status = 'completed' order by t.started_at desc limit 1), 'next', private.tp_next_trip(b.id, cfg.timezone));
end; $$;

/** Stores positions from the phone's queue. A bad position is left out, so one can never block the rest. */
create or replace function public.transport_api_device_sync(p_token_hash text, p_points jsonb, p_status jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare d public.transport_devices := private.tp_device(p_token_hash); g public.school_bus_gps_devices; cfg public.transport_settings; n_ok integer := 0; n_all integer := coalesce(jsonb_array_length(p_points), 0); v_fix timestamptz;
begin
 perform private.tp_need_school(d.school_id);
 if n_all > 200 then perform private.tp_fail(400, 'Send up to 200 positions at a time.'); end if;
 select * into g from public.school_bus_gps_devices where id = d.gps_device_id;
 if g.id is null then perform private.tp_fail(401, 'The school office has removed this device.'); end if;
 with raw as (select (x->>'lat')::float8 lat, (x->>'lng')::float8 lng, (x->>'speed')::float8 speed, (x->>'heading')::float8 heading, (x->>'accuracy')::float8 accuracy, to_timestamp((x->>'t')::float8 / 1000) at from jsonb_array_elements(coalesce(p_points, '[]')) x
   where jsonb_typeof(x->'lat') = 'number' and jsonb_typeof(x->'lng') = 'number' and jsonb_typeof(x->'t') = 'number' and coalesce(jsonb_typeof(x->'speed'), 'null') in ('number','null') and coalesce(jsonb_typeof(x->'heading'), 'null') in ('number','null') and coalesce(jsonb_typeof(x->'accuracy'), 'null') in ('number','null')),
 good as (select distinct on (at) * from raw where lat between -90 and 90 and lng between -180 and 180 and not (lat = 0 and lng = 0) and coalesce(speed, 0) between 0 and 300 and coalesce(accuracy, 0) between 0 and 1000 and at between now() - interval '72 hours' and now() + interval '2 minutes' order by at),
 added as (insert into public.school_bus_gps_positions(school_id, bus_id, device_id, latitude, longitude, speed_kph, heading, accuracy_m, recorded_at, source)
  select d.school_id, d.bus_id, g.id, lat, lng, speed, case when heading >= 0 then round(heading)::int % 360 end, accuracy, at, 'phone' from good order by at on conflict (device_id, recorded_at) where source = 'phone' do nothing returning recorded_at)
 select count(*), max(at) into n_ok, v_fix from good;
 update public.transport_devices set last_sync_at = now(), last_fix_at = greatest(last_fix_at, v_fix), battery = case when jsonb_typeof(p_status->'battery') = 'number' then least(100, greatest(0, round((p_status->>'battery')::numeric)))::smallint else battery end,
  charging = case when jsonb_typeof(p_status->'charging') = 'boolean' then (p_status->>'charging')::boolean else charging end, queued = case when jsonb_typeof(p_status->'queued') = 'number' then least(100000, greatest(0, (p_status->>'queued')::numeric))::int else 0 end,
  gps_state = left(p_status->>'gps', 40), network = left(p_status->>'network', 20), background = coalesce(p_status->>'background', '') = 'true', app_version = coalesce(left(p_status->>'version', 40), app_version) where id = d.id;
 if n_ok > 0 then update public.school_bus_gps_devices set status = 'active', last_seen_at = now(), updated_at = now() where id = g.id; end if;
 cfg := private.tp_settings(d.school_id);
 return jsonb_build_object('now', now(), 'accepted', n_ok, 'refused', n_all - n_ok, 'config', jsonb_build_object('moving_seconds', cfg.moving_seconds, 'idle_seconds', cfg.idle_seconds), 'trip', (select private.tp_trip_json(t) from public.transport_trips t where t.bus_id = d.bus_id and t.status = 'running'));
end; $$;

create or replace function public.transport_api_device_trip(p_token_hash text, p_action text, p_direction text)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.transport_devices := private.tp_device(p_token_hash); b public.school_transport_buses; t public.transport_trips; x public.transport_trip_schedules; loc timestamp;
begin
 perform private.tp_need_school(d.school_id); perform pg_advisory_xact_lock(hashtextextended('transport:'||d.bus_id::text, 0));
 select * into b from public.school_transport_buses where id = d.bus_id; select * into t from public.transport_trips where bus_id = d.bus_id and status = 'running';
 if p_action = 'start' then
  if t.id is not null then perform private.tp_fail(409, 'A trip is already running.'); end if;
  if b.status <> 'active' then perform private.tp_fail(409, 'This bus is not in service. The school office can change that under Buses.'); end if;
  if p_direction is null or p_direction not in ('morning','evening') then perform private.tp_fail(400, 'Choose the morning or the evening trip.'); end if;
  loc := now() at time zone (private.tp_settings(d.school_id)).timezone;
  select s.* into x from public.transport_trip_schedules s where s.bus_id = d.bus_id and s.direction = p_direction and extract(isodow from loc)::smallint = any(s.weekdays) and loc between loc::date + s.start_time - interval '1 hour' and loc::date + s.end_time
   and not exists (select 1 from public.transport_trips o where o.schedule_id = s.id and o.trip_date = loc::date) order by s.start_time limit 1;
  perform private.tp_start(b, p_direction, now(), x, 'driver');
 elsif p_action = 'end' then
  if t.id is null then perform private.tp_fail(409, 'No trip is running.'); end if;
  perform private.tp_finish(t.id, now(), 'driver');
 else perform private.tp_fail(400, 'Unknown action.'); end if;
end; $$;

-- Parents -------------------------------------------------------------
create or replace function public.transport_api_school(p_qr text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v text;
begin
 select school_id into v from public.transport_settings where qr_token = p_qr;
 if v is null then perform private.tp_fail(404, 'This QR code is not valid. Ask the school for the current one.'); end if;
 perform private.tp_need_school(v);
 return private.tp_school_json(v);
end; $$;

/**
 * Checks a code (and with a new password uses it up). The answer is a value, not an error, so that a failed try is remembered.
 * A wrong number and a wrong code get the same answer.
 */
create or replace function public.transport_api_parent_code(p_school_id text, p_phone text, p_code text, p_password text default null, p_session_hash text default null, p_agent text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents; c public.transport_parent_codes; v_phone text := private.sms_normalize_phone(p_phone); v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g')); wrong constant jsonb := '{"ok":false,"status":400,"error":"The mobile number or the activation code is not right. Codes come from the school office and work once."}';
begin
 perform private.tp_need_school(p_school_id);
 select * into p from public.transport_parents where school_id = p_school_id and phone = v_phone for update;
 if p.id is null then perform extensions.crypt(v_code, extensions.gen_salt('bf', 7)); return wrong; end if;
 if p.locked_until > now() then return jsonb_build_object('ok', false, 'status', 429, 'error', 'Too many wrong tries. Try again in 15 minutes.'); end if;
 select * into c from public.transport_parent_codes where parent_id = p.id and used_at is null and cancelled_at is null and expires_at > now();
 if c.id is null or extensions.crypt(v_code, c.code_hash) <> c.code_hash then
  update public.transport_parents set failed = case when failed >= 4 then 0 else failed + 1 end, locked_until = case when failed >= 4 then now() + interval '15 minutes' end where id = p.id;
  if p.failed >= 4 then perform private.write_audit(p_school_id, 'parent_access.locked', 'Transport', 'parent', p.id::text, '{}', 'failure'); end if;
  return wrong;
 end if;
 if not exists (select 1 from private.tp_children(p_school_id, v_phone)) then return jsonb_build_object('ok', false, 'status', 403, 'error', 'This number is no longer in the admission records. Please ask the school office.'); end if;
 if p_password is null then update public.transport_parents set failed = 0, locked_until = null where id = p.id; return jsonb_build_object('ok', true); end if;
 if length(p_password) < 8 or octet_length(p_password) > 72 then return jsonb_build_object('ok', false, 'status', 400, 'error', 'Choose a password of 8 to 72 characters.'); end if;
 update public.transport_parent_codes set used_at = now() where id = c.id;
 delete from public.transport_parent_sessions where parent_id = p.id;       -- a new code also signs out every phone used before
 update public.transport_parents set password_hash = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), status = 'active', activated_at = now(), last_seen_at = now(), failed = 0, locked_until = null where id = p.id;
 insert into public.transport_parent_sessions(parent_id, token_hash, user_agent) values (p.id, p_session_hash, left(p_agent, 300));
 perform private.write_audit(p_school_id, 'parent_access.activated', 'Transport', 'parent', p.id::text, '{}');
 return jsonb_build_object('ok', true);
end; $$;

create or replace function public.transport_api_parent_login(p_school_id text, p_phone text, p_password text, p_session_hash text, p_agent text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents; wrong constant jsonb := '{"ok":false,"status":400,"error":"The mobile number or the password is not right."}';
begin
 perform private.tp_need_school(p_school_id);
 select * into p from public.transport_parents where school_id = p_school_id and phone = private.sms_normalize_phone(p_phone) for update;
 if p.locked_until > now() then return jsonb_build_object('ok', false, 'status', 429, 'error', 'Too many wrong tries. Try again in 15 minutes.'); end if;
 if p.id is null or p.status <> 'active' or p.password_hash is null then perform extensions.crypt(coalesce(p_password, ''), extensions.gen_salt('bf', 10)); return wrong; end if;
 if octet_length(p_password) > 72 or extensions.crypt(coalesce(p_password, ''), p.password_hash) <> p.password_hash then
  update public.transport_parents set failed = case when failed >= 4 then 0 else failed + 1 end, locked_until = case when failed >= 4 then now() + interval '15 minutes' end where id = p.id;
  if p.failed >= 4 then perform private.write_audit(p_school_id, 'parent_access.locked', 'Transport', 'parent', p.id::text, '{}', 'failure'); end if;
  return wrong;
 end if;
 update public.transport_parents set failed = 0, locked_until = null, last_seen_at = now() where id = p.id;
 insert into public.transport_parent_sessions(parent_id, token_hash, user_agent) values (p.id, p_session_hash, left(p_agent, 300));
 delete from public.transport_parent_sessions where parent_id = p.id and id not in (select id from public.transport_parent_sessions where parent_id = p.id order by created_at desc limit 5);
 return jsonb_build_object('ok', true);
end; $$;

create or replace function private.tp_parent(p_session_hash text)
returns public.transport_parents language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents; s public.transport_parent_sessions;
begin
 select * into s from public.transport_parent_sessions where token_hash = p_session_hash and expires_at > now();
 if s.id is not null then select * into p from public.transport_parents where id = s.parent_id and status = 'active'; end if;
 if p.id is null then perform private.tp_fail(401, 'Please sign in again.'); end if;
 perform private.tp_need_school(p.school_id);
 if s.last_used_at < now() - interval '10 minutes' then
  update public.transport_parent_sessions set last_used_at = now(), expires_at = now() + interval '180 days' where id = s.id; update public.transport_parents set last_seen_at = now() where id = p.id;
 end if;
 return p;
end; $$;
/** The bus of one child. Refuses every child that is not linked to this parent in the admission records. */
create or replace function private.tp_seat(p public.transport_parents, p_student text)
returns public.school_transport_allotments language plpgsql stable security definer set search_path = '' as $$
declare a public.school_transport_allotments;
begin
 if not exists (select 1 from private.tp_children(p.school_id, p.phone) s where s.person_id = p_student) then perform private.tp_fail(403, 'This student is not linked to your number.'); end if;
 select * into a from public.school_transport_allotments x where x.school_id = p.school_id and x.student_person_id = p_student and x.status = 'active' and x.start_date <= current_date + 1 and (x.end_date is null or x.end_date >= current_date);
 return a;
end; $$;

create or replace function public.transport_api_parent_home(p_session_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents := private.tp_parent(p_session_hash); cfg public.transport_settings := private.tp_settings(p.school_id);
begin
 return jsonb_build_object('now', now(), 'school', private.tp_school_json(p.school_id), 'phone', p.phone, 'push', exists (select 1 from public.transport_parent_sessions where token_hash = p_session_hash and push is not null),
  'unread', (select count(*) from public.transport_notifications where parent_id = p.id and read_at is null),
  'children', coalesce((select jsonb_agg(jsonb_build_object('id', s.person_id, 'name', s.full_name, 'standard', private.student_standard(s.details), 'section', s.details->>'section', 'photo_path', s.photo_path,
    'transport', case when a.id is not null then jsonb_build_object('bus', b.bus_number, 'registration', b.registration_number, 'bus_status', b.status, 'route', r.route_name, 'stop_key', a.pickup_stop_id, 'stop', st.stop_name, 'pickup', st.pickup_time, 'drop', st.drop_time,
      'driver', d.full_name, 'driver_phone', case when cfg.share_driver_phone then coalesce(nullif(d.details->>'phone', ''), d.details->>'mobile') end,
      'trip', (select private.tp_trip_json(t) from public.transport_trips t where t.bus_id = b.id and t.status = 'running'),
      'today', (select coalesce(jsonb_agg(jsonb_build_object('direction', t.direction, 'status', t.status, 'started_at', t.started_at, 'ended_at', t.ended_at, 'child_at', (select x.arrived_at from public.transport_trip_stops x where x.trip_id = t.id and x.stop_key = a.pickup_stop_id::text), 'school_at', (select x.arrived_at from public.transport_trip_stops x where x.trip_id = t.id and x.stop_key = 'school')) order by t.started_at), '[]') from public.transport_trips t where t.bus_id = b.id and t.trip_date = (now() at time zone cfg.timezone)::date),
      'plan', (select coalesce(jsonb_agg(jsonb_build_object('direction', x.direction, 'start', to_char(x.start_time, 'HH24:MI'), 'end', to_char(x.end_time, 'HH24:MI'), 'weekdays', x.weekdays) order by x.start_time), '[]') from public.transport_trip_schedules x where x.bus_id = b.id),
      'next', private.tp_next_trip(b.id, cfg.timezone)) end) order by s.full_name)
   from private.tp_children(p.school_id, p.phone) s cross join lateral private.tp_seat(p, s.person_id) a left join public.school_transport_buses b on b.id = a.bus_id left join public.school_transport_routes r on r.id = b.route_id
   left join public.school_transport_stops st on st.id = a.pickup_stop_id left join public.school_people d on d.school_id = b.school_id and d.person_id = b.driver_person_id), '[]'));
end; $$;

/** The running trip of the child's own bus. Outside a trip the place of the bus is not shared. */
create or replace function public.transport_api_parent_live(p_session_hash text, p_student text, p_path boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents := private.tp_parent(p_session_hash); a public.school_transport_allotments := private.tp_seat(p, p_student); t public.transport_trips; cfg public.transport_settings;
begin
 if a.id is null then return jsonb_build_object('now', now(), 'trip', null); end if;
 cfg := private.tp_settings(p.school_id); select * into t from public.transport_trips where bus_id = a.bus_id and status = 'running';
 return jsonb_build_object('now', now(), 'stop_key', a.pickup_stop_id, 'trip', private.tp_trip_json(t), 'channel', case when t.id is not null then 'bus-'||t.channel end,
  'position', case when t.last_at is not null then jsonb_build_object('lat', t.last_lat, 'lng', t.last_lng, 'speed', t.last_speed, 'heading', t.last_heading, 'at', t.last_at) end,
  'path', case when p_path and t.id is not null then (select points from public.transport_route_paths where route_id = t.route_id and direction = t.direction) end, 'next', private.tp_next_trip(a.bus_id, cfg.timezone));
end; $$;

/** Trips of the child's present bus since the child began to use it. */
create or replace function public.transport_api_parent_history(p_session_hash text, p_student text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents := private.tp_parent(p_session_hash); a public.school_transport_allotments := private.tp_seat(p, p_student);
begin
 return jsonb_build_object('stop_key', a.pickup_stop_id, 'trips', coalesce((select jsonb_agg(private.tp_trip_json(t) order by t.started_at desc) from (select * from public.transport_trips where bus_id = a.bus_id and status = 'completed' and trip_date >= a.start_date and started_at > now() - interval '60 days' order by started_at desc limit 40) t), '[]'));
end; $$;

create or replace function public.transport_api_parent_inbox(p_session_hash text, p_read boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents := private.tp_parent(p_session_hash); v jsonb;
begin
 select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'title', n.title, 'body', n.body, 'at', n.at, 'read', n.read_at is not null, 'students', n.student_ids) order by n.at desc), '[]') into v from (select * from public.transport_notifications where parent_id = p.id order by at desc limit 60) n;
 if p_read then update public.transport_notifications set read_at = now() where parent_id = p.id and read_at is null; end if;
 return v;
end; $$;
create or replace function public.transport_api_parent_push(p_session_hash text, p_subscription jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin perform private.tp_parent(p_session_hash); update public.transport_parent_sessions set push = p_subscription where token_hash = p_session_hash; end; $$;
create or replace function public.transport_api_parent_logout(p_session_hash text)
returns void language sql security definer set search_path = '' as $$ delete from public.transport_parent_sessions where token_hash = p_session_hash; $$;
/** Changing the password signs out every other phone. */
create or replace function public.transport_api_parent_password(p_session_hash text, p_old text, p_new text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.transport_parents := private.tp_parent(p_session_hash);
begin
 if p.locked_until > now() then return jsonb_build_object('ok', false, 'status', 429, 'error', 'Too many wrong tries. Try again in 15 minutes.'); end if;
 if extensions.crypt(coalesce(p_old, ''), p.password_hash) <> p.password_hash then
  update public.transport_parents set failed = case when failed >= 4 then 0 else failed + 1 end, locked_until = case when failed >= 4 then now() + interval '15 minutes' end where id = p.id;
  return jsonb_build_object('ok', false, 'status', 400, 'error', 'The present password is not right.'); end if;
 if length(coalesce(p_new, '')) < 8 or octet_length(p_new) > 72 then return jsonb_build_object('ok', false, 'status', 400, 'error', 'Choose a password of 8 to 72 characters.'); end if;
 update public.transport_parents set password_hash = extensions.crypt(p_new, extensions.gen_salt('bf', 10)), failed = 0 where id = p.id;
 delete from public.transport_parent_sessions where parent_id = p.id and token_hash <> p_session_hash;
 perform private.write_audit(p.school_id, 'parent_access.password_changed', 'Transport', 'parent', p.id::text, '{}');
 return jsonb_build_object('ok', true);
end; $$;

-- Browser notifications -----------------------------------------------
create or replace function public.transport_api_worker_ok(p_secret text)
returns boolean language sql stable security definer set search_path = '' as $$ select coalesce(length(p_secret) > 20 and p_secret = (select decrypted_secret from vault.decrypted_secrets where name = 'transport_worker_secret'), false); $$;
create or replace function public.transport_api_push_claim(p_limit integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
 update public.transport_notifications n set push_status = 'none' where n.push_status = 'queued' and (n.at < now() - interval '15 minutes' or not exists (select 1 from public.transport_parent_sessions s where s.parent_id = n.parent_id and s.push is not null and s.expires_at > now()));
 with take as (update public.transport_notifications set push_status = 'sending' where id in (select id from public.transport_notifications where push_status = 'queued' order by id limit p_limit for update skip locked) returning *)
 select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'body', t.body, 'kind', t.kind, 'trip', t.trip_id, 'to', (select jsonb_agg(jsonb_build_object('id', s.id, 'push', s.push)) from public.transport_parent_sessions s where s.parent_id = t.parent_id and s.push is not null and s.expires_at > now()))), '[]') into v from take t;
 return v;
end; $$;
create or replace function public.transport_api_push_done(p_id bigint, p_sent boolean, p_dead uuid[])
returns void language sql security definer set search_path = '' as $$
 update public.transport_notifications set push_status = case when p_sent then 'sent' else 'none' end where id = p_id;
 update public.transport_parent_sessions set push = null where id = any(p_dead);
$$;
create or replace function private.tp_wake_worker()
returns void language plpgsql security definer set search_path = '' as $$
begin
 perform net.http_post(url := 'https://rofbsjdsxqwbccnoyvyp.supabase.co/functions/v1/transport-api', headers := jsonb_build_object('Content-Type', 'application/json', 'x-transport-worker', (select decrypted_secret from vault.decrypted_secrets where name = 'transport_worker_secret')), body := '{"action":"send_push"}'::jsonb, timeout_milliseconds := 20000);
exception when others then raise warning 'transport push call failed: %', sqlerrm;
end; $$;

do $$ declare f record; begin
 for f in select p.oid::regprocedure sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'private' and p.proname like 'tp\_%') or (n.nspname = 'public' and p.proname like 'transport\_%') loop
  execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  if f.nspname = 'public' then execute format('grant execute on function %s to %s', f.sig, case when f.proname like 'transport\_api\_%' then 'service_role' else 'authenticated' end); end if;
 end loop;
end $$;
do $$ begin
 if not exists (select 1 from vault.secrets where name = 'transport_worker_secret') then perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'transport_worker_secret', 'Shared secret for Transport 2.0 notifications'); end if;
 if not exists (select 1 from cron.job where jobname = 'radx-transport-push') then
  perform cron.schedule('radx-transport-push', '* * * * *', $job$ select private.tp_wake_worker() where exists (select 1 from public.transport_notifications where push_status = 'queued'); $job$);
 end if;
end $$;
commit;
