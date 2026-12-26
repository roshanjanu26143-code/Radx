\set ON_ERROR_STOP 1
insert into auth.users(id,email) select ('00000000-0000-0000-0000-0000000000'||x)::uuid, m from (values ('a1','one@school.test'),('a2','two@school.test'),('f1','super.admin@radx.test'),('f2','platform.admin@radx.test')) t(x,m);
insert into public.platform_admins(user_id, email, full_name, role_code, must_change_password) values ('00000000-0000-0000-0000-0000000000f1','super.admin@radx.test','Super Admin','super_owner',false),('00000000-0000-0000-0000-0000000000f2','platform.admin@radx.test','Platform Admin','platform_admin',false);
insert into public.school_tenants(school_id, school_name, admin_user_id, admin_email, plan_code, plan_status, trial_ends_at) values
 ('S1','Sample Matriculation School','00000000-0000-0000-0000-0000000000a1','one@school.test','PREMIUM','trial',now()+interval '9 days'),('S2','Example Public School','00000000-0000-0000-0000-0000000000a2','two@school.test','PREMIUM','trial',now()+interval '9 days');
insert into public.transport_parents(id, school_id, phone, status) select ('10000000-0000-0000-0000-00000000000'||n)::uuid, (select school_id from public.school_tenants where admin_email = case when n < 4 then 'one@school.test' else 'two@school.test' end), '900000000'||n, 'active' from generate_series(1,6) n;
insert into public.transport_parent_sessions(parent_id, token_hash) select ('10000000-0000-0000-0000-00000000000'||n)::uuid, encode(extensions.digest(repeat(n::text,64),'sha256'),'hex') from generate_series(1,6) n;
-- a Beta in Testing, with an installer the test puts into storage
do $$ declare i uuid; begin
 insert into public.app_releases(product_id, version, channel, min_windows, summary, created_by) select id, '1.0.0-beta.1', 'beta', 'Windows 10, 64-bit', 'First test version of the Windows app.', '00000000-0000-0000-0000-0000000000f1' from public.release_products where slug = 'acadamix' returning id into i;
 insert into public.app_release_notes(release_id, category, body) values (i, 'features', 'Acadamix opens in its own window on Windows'), (i, 'improvements', 'Updates are offered inside the app');
 update public.app_releases set file_path = 'test/beta1.exe', file_version = version, file_name = 'RADX-Acadamix-1.0.0-beta.1.exe', file_size = 12, sha256 = encode(extensions.digest('MZ installer','sha256'),'hex'), update_signature = 's', update_signature_ok = true, signature_status = 'unsigned', file_verified_at = now(), status = 'testing' where id = i;
end $$;
-- a bus of the first school with its phone, signed in with the token bbbb...
do $$ declare s text := (select school_id from public.school_tenants where admin_email = 'one@school.test'); g uuid; begin
 insert into public.school_transport_routes(id, school_id, route_name, start_point, end_point) values ('20000000-0000-0000-0000-000000000001', s, 'North', 'Town', 'School');
 insert into public.school_transport_buses(id, school_id, route_id, registration_number, bus_number) values ('40000000-0000-0000-0000-000000000001', s, '20000000-0000-0000-0000-000000000001', 'TN 23 A 1', '7');
 insert into public.school_bus_gps_devices(school_id, bus_id, provider_name, device_imei, protocol_type, integration_mode, status, created_by) values (s, '40000000-0000-0000-0000-000000000001', 'RADX Bus Device', '912345678901234', 'radx_phone', 'radx_app', 'pending', '00000000-0000-0000-0000-0000000000a1') returning id into g;
 insert into public.transport_devices(school_id, bus_id, gps_device_id, token_hash, platform, model) values (s, '40000000-0000-0000-0000-000000000001', g, encode(extensions.digest(repeat('b',64),'sha256'),'hex'), 'Android', 'Sample phone');
end $$;
