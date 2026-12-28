-- The map of the Bus Device also shows the route while no trip runs: device_state gives the places of the stops and of the school.
-- Only the phone of the bus gets them, as before; the function keeps its rights.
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
  'route', jsonb_build_object('name', r.route_name, 'start', r.start_point, 'end', r.end_point, 'stops', (select coalesce(jsonb_agg(jsonb_build_object('name', s.stop_name, 'pickup', s.pickup_time, 'drop', s.drop_time, 'placed', s.latitude is not null, 'lat', s.latitude, 'lng', s.longitude) order by s.stop_order), '[]') from public.school_transport_stops s where s.route_id = r.id)),
  'place', case when cfg.school_lat is not null then jsonb_build_object('lat', cfg.school_lat, 'lng', cfg.school_lng) end,
  'device', jsonb_build_object('activated_at', d.activated_at, 'last_sync_at', d.last_sync_at, 'last_fix_at', d.last_fix_at), 'config', jsonb_build_object('moving_seconds', cfg.moving_seconds, 'idle_seconds', cfg.idle_seconds),
  'trip', (select private.tp_trip_json(t) from public.transport_trips t where t.bus_id = b.id and t.status = 'running'),
  'last_trip', (select private.tp_trip_json(t) - 'stops' from public.transport_trips t where t.bus_id = b.id and t.status = 'completed' order by t.started_at desc limit 1), 'next', private.tp_next_trip(b.id, cfg.timezone));
end; $$;
