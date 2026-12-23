-- 15 dummy schools for development and tests. NOT a migration: it refuses to run anywhere but a local test database.
do $$ begin
 if current_database() !~ '^(stg_test_|radx_demo)' or exists (select 1 from public.school_tenants) then raise exception 'Dummy schools may only be loaded into an empty local test database'; end if;
end $$;
create temp table demo(n int, id text, name text, city text, st text, plan text, extra_gb numeric, used_gb numeric, start_gb numeric, status text, students int);
insert into demo values
 (1,'2026RADX001','RADX Public School','Chennai','Tamil Nadu','PRO',35,42,42,'active',1240),
 (2,'2026RADX002','Vidya Mandir Higher Secondary School','Coimbatore','Tamil Nadu','PREMIUM',0,18.4,14,'active',860),
 (3,'2026RADX003','Sri Saraswathi Vidyalaya','Madurai','Tamil Nadu','PRO',25,25,19,'active',910),
 (4,'2026RADX004','Delhi Heritage School','New Delhi','Delhi','PREMIUM',50,85,61,'active',2150),
 (5,'2026RADX005','Green Valley Matriculation School','Salem','Tamil Nadu','STARTER',15,20,12,'active',540),
 (6,'2026RADX006','Kendriya Bal Vikas School','Bhopal','Madhya Pradesh','STARTER',10,14.4,9,'active',480),
 (7,'2026RADX007','St. Thomas Convent School','Kochi','Kerala','PRO',30,31.5,24,'active',1015),
 (8,'2026RADX008','Little Flower English School','Thrissur','Kerala','STARTER',5,7.2,5.5,'active',365),
 (9,'2026RADX009','Narayana Gurukulam','Hyderabad','Telangana','PREMIUM',100,96,70,'active',3020),
 (10,'2026RADX010','Bharathi Vidya Bhavan','Tiruchirappalli','Tamil Nadu','PRO',20,33.6,25,'active',1130),
 (11,'2026RADX011','Sunrise International Academy','Bengaluru','Karnataka','CUSTOM',0,64,48,'active',1890),
 (12,'2026RADX012','Maharishi Public School','Jaipur','Rajasthan','STARTER',0,3.1,1.2,'active',310),
 (13,'2026RADX013','Holy Angels School','Pune','Maharashtra','PRO',10,16.8,22,'active',720),
 (14,'2026RADX014','Shanti Niketan Primary School','Kolkata','West Bengal','BASIC',0,0.4,0.1,'trial',150),
 (15,'2026RADX015','Crescent Matriculation School','Vellore','Tamil Nadu','STARTER',10,11.2,8,'suspended',420);
insert into auth.users(id, email) select ('00000000-0000-0000-0000-0000000100'||lpad(n::text,2,'0'))::uuid, 'admin@school'||n||'.example' from demo;
insert into public.school_tenants(school_id, school_name, admin_user_id, admin_email, city_town, state, address_line_1, pincode, student_strength, storage_extra_bytes, created_at)
select id, name, ('00000000-0000-0000-0000-0000000100'||lpad(n::text,2,'0'))::uuid, 'admin@school'||n||'.example', city, st, n||', School Road', '6000'||lpad(n::text,2,'0'), students, (extra_gb*1073741824)::bigint, now() - interval '200 days' + n * interval '3 days' from demo;
update public.school_tenants t set account_status = 'suspended' from demo d where d.id = t.school_id and d.status = 'suspended';
update public.school_subscriptions s set plan_id = p.id, plan_version_id = p.current_version_id, status = 'active', billing_basis = 'complimentary', trial_ends_at = null, current_period_start = now() - interval '100 days', current_period_end = now() + interval '200 days'
 from demo d join public.subscription_plans p on p.code = d.plan where s.school_id = d.id and d.plan <> 'BASIC';
insert into public.subscription_billing_profiles(school_id, legal_name, address, state, email, phone) select id, name, n||', School Road, '||city, st, 'accounts@school'||n||'.example', '98400000'||lpad(n::text,2,'0') from demo;

-- Terms used by the dummy schools: PRO includes 5 GB free of the extra-storage price, as in the example in the specification.
insert into public.storage_price_rules(effective_month, price_paise_per_gb, minimum_bill_paise, gst_rate_bp, billing_cycle, included_by_plan, reason)
values (date '2020-01-01', 600, 0, 1800, 'monthly', '{"PRO":5368709120}', 'Dummy terms');
insert into public.storage_price_rules(school_id, effective_month, price_paise_per_gb, reason) values ('2026RADX009', date '2020-01-01', 500, 'Dummy agreed price');
update public.storage_settings set billing_starts_on = (date_trunc('month', private.stg_today()) - interval '3 months')::date;

-- Records: only counts matter
insert into public.school_people(school_id, person_id, record_type, full_name) select d.id, 'S'||g, 'Student', 'Dummy student '||g from demo d, generate_series(1, least(d.students, 180)) g;
insert into public.school_people(school_id, person_id, record_type, full_name) select d.id, 'T'||g, 'Teacher', 'Dummy teacher '||g from demo d, generate_series(1, 8) g;
insert into public.school_people(school_id, person_id, record_type, full_name) select d.id, 'F'||g, 'Staff', 'Dummy staff '||g from demo d, generate_series(1, 5) g;

-- Files: only their size is recorded; there is nothing behind them. 40 files per school, exactly the target size in total.
insert into storage.buckets(id, name) values ('school-branding','b'),('school-person-photos','b'),('school-admission-documents','b'),('school-announcements','b'),('ai-knowledge','b') on conflict do nothing;
insert into storage.objects(bucket_id, name, metadata, created_at)
select x.b, d.id||'/'||x.p||'/'||g||x.e, jsonb_build_object('size', (d.used_gb*1073741824/40)::bigint, 'mimetype', x.m), now() - g * interval '2 days' - interval '3 hours'
from demo d, generate_series(1,40) g cross join lateral (select * from (values (0,'school-admission-documents','S'||g,'.pdf','application/pdf'),(1,'school-person-photos','S'||g,'.jpg','image/jpeg'),(2,'school-admission-documents','T'||(g%8+1),'.pdf','application/pdf'),
 (3,'school-person-photos','S'||g,'.jpg','image/jpeg'),(4,'school-branding','logo','.png','image/png'),(5,'school-admission-documents','F'||(g%5+1),'.jpg','image/jpeg'),(6,'ai-knowledge','x','.pdf','application/pdf')) v(i,b,p,e,m) where v.i = g % 7) x;

-- Daily history for the finished months, rising or falling to today's size
insert into public.storage_usage_daily(school_id, day, used_bytes, images_count, images_bytes, files_count, files_bytes, allocated_bytes, plan_included_bytes, extra_bytes)
select d.id, g::date, u.b, 17, (u.b*0.42)::bigint, 23, u.b - (u.b*0.42)::bigint, (a.j->>'allocated_bytes')::bigint, (a.j->>'plan_included_bytes')::bigint, (a.j->>'extra_bytes')::bigint
from demo d cross join lateral (select private.stg_allowance(d.id) j) a cross join generate_series(date_trunc('month', private.stg_today()) - interval '3 months', private.stg_today() - 1, interval '1 day') g
cross join lateral (select ((d.start_gb + (d.used_gb - d.start_gb) * (g::date - (date_trunc('month', private.stg_today()) - interval '3 months')::date) / greatest(private.stg_today() - (date_trunc('month', private.stg_today()) - interval '3 months')::date, 1)) * 1073741824)::bigint b) u;
