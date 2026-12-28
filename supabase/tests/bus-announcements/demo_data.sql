-- Buses, bus students and use for the 15 dummy schools of storage-billing/demo_data.sql, to look at Transport usage in RADX Control. Local databases only.
do $$ begin if current_database() !~ '^(radx_demo|stg_test)' then raise exception 'Dummy data belongs in a local demo database'; end if; end $$;
set session_replication_role = replica;
create temp table fleet(id text, package text, buses int, resting int, students int, gps int, told int);
insert into fleet values ('2026RADX001','GROWTH',8,1,412,5200,640),('2026RADX002','STARTER',3,0,251,1900,320),('2026RADX003','FREE',1,0,40,300,55),('2026RADX004','PREMIUM',19,2,1260,14800,2100),('2026RADX005','STARTER',2,0,96,900,130),('2026RADX006','FREE',1,1,84,310,90),('2026RADX007','GROWTH',9,0,702,6100,980),('2026RADX011','CUSTOM',31,2,2210,30500,3900),('2026RADX013','FREE',2,0,110,700,140);
insert into public.school_transport_routes(id, school_id, route_name, start_point, end_point) select md5(id)::uuid, id, 'Route 1', 'Town', 'School' from fleet;
insert into public.school_transport_buses(school_id, route_id, registration_number, bus_number, status) select id, md5(id)::uuid, 'TN 23 DM '||(1000 + g), g::text, case when g > buses then 'maintenance' else 'active' end from fleet, generate_series(1, buses + resting) g;
insert into public.school_transport_allotments(school_id, student_person_id, route_id, bus_id) select f.id, 'B'||g, md5(f.id)::uuid, (select b.id from public.school_transport_buses b where b.school_id = f.id limit 1) from fleet f, generate_series(1, f.students) g;
set session_replication_role = origin;
select private.tp_plan(school_id) from public.school_tenants;
select private.tp_apply_terms(id, private.tp_terms(package, '{"price_paise":249900,"bus_limit":40,"student_limit":4000}'), '00000000-0000-0000-0000-0000000000f1') from fleet;
update public.transport_subscriptions set paid_from = (date_trunc('month', private.stg_today()) - interval '3 months')::date, enforcement = 'enforce' where price_paise > 0;
insert into public.transport_usage_daily(school_id, day, announcements, gps_updates) select id, private.stg_today() - g, (told * (.8 + (g * 7 % 5) / 12.0))::int, (gps * (.8 + (g * 3 % 5) / 12.0))::int from fleet, generate_series(0, 29) g where extract(isodow from private.stg_today() - g) < 7 on conflict do nothing;
insert into public.transport_month_charges(school_id, month, package_code, amount_paise) select s.school_id, g::date, s.package_code, s.price_paise from public.transport_subscriptions s, generate_series(date_trunc('month', private.stg_today()) - interval '3 months', date_trunc('month', private.stg_today()) - interval '1 month', interval '1 month') g where s.price_paise > 0;
with a as (insert into public.storage_adjustments(school_id, description, amount_paise, reason, created_by) select school_id, 'Transport package, '||to_char(month, 'FMMonth YYYY'), amount_paise, 'Monthly price of the transport package', '00000000-0000-0000-0000-0000000000f1' from public.transport_month_charges returning id, school_id, description)
update public.transport_month_charges c set adjustment_id = a.id from a where a.school_id = c.school_id and a.description = 'Transport package, '||to_char(c.month, 'FMMonth YYYY');
insert into public.transport_package_requests(school_id, package_code, from_code, price_paise, note, requested_by) select '2026RADX013', 'STARTER', 'FREE', 29900, 'We bought a second bus.', admin_user_id from public.school_tenants where school_id = '2026RADX013';
select private.tp_usage_alert(id) from fleet; select private.tp_run_packages(); select private.platform_collect();
