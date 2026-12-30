\set QUIET on
\pset tuples_only on
set client_min_messages = warning;
create function pg_temp.ok(p boolean, l text) returns void language plpgsql as $$ begin if p is not true then raise exception 'FAIL %', l; end if; raise warning 'ok %', l; end; $$;
create function pg_temp.err(p_sql text, p_like text, l text) returns void language plpgsql as $$ begin
 begin execute p_sql; exception when others then if sqlerrm like p_like then raise warning 'ok %', l; return; end if; raise exception 'FAIL % (got: %)', l, sqlerrm; end;
 raise exception 'FAIL % (no error)', l; end; $$;
create function pg_temp.act(p_uid text, p_admin boolean default true, p_aal text default 'aal2') returns void language plpgsql security definer as $$ begin
 perform set_config('request.jwt.claims', case when p_uid is null then '' else json_build_object('sub', p_uid, 'aal', p_aal, 'role', 'authenticated')::text end, false);
 perform set_config('request.headers', case when p_admin then json_build_object('x-radx-gateway', (select secret from vault.secrets where name = 'radx_platform_gateway_secret'))::text else '{}' end, false); end; $$;
create function pg_temp.prod(p text) returns jsonb language sql as $$ select x from jsonb_array_elements(public.cc_products()->'products') x where x->>'slug' = p $$;
create function pg_temp.pub() returns jsonb language sql security definer as $$ select public.website_public() $$;
grant execute on all functions in schema pg_temp to public;
\set OWNER '''00000000-0000-0000-0000-0000000000f1'''
\set PADMIN '''00000000-0000-0000-0000-0000000000f2'''
\set ANALYST '''00000000-0000-0000-0000-0000000000f3'''
\set SCHOOL '''00000000-0000-0000-0000-0000000000a1'''
insert into auth.users(id, email) values (:OWNER,'owner@radx.test'),(:PADMIN,'padmin@radx.test'),(:ANALYST,'an@radx.test'),(:SCHOOL,'a@school.test');
insert into public.platform_admins(user_id, email, full_name, role_code, must_change_password) values (:OWNER,'owner@radx.test','Owner','super_owner',false),(:PADMIN,'padmin@radx.test','Admin','platform_admin',false),(:ANALYST,'an@radx.test','Analyst','read_only_analyst',false);
insert into school_tenants(school_id, school_name, admin_user_id, admin_email, state) values ('SA','School A',:SCHOOL,'a@school.test','Tamil Nadu');

-- Existing data is kept
reset role;
select pg_temp.ok((select count(*) from release_products) = 1 and (select status from release_products where slug='acadamix') = 'live' and (select customer_label from release_products where slug='acadamix') = 'Schools', 'Acadamix becomes the live product, nothing else is added');
select pg_temp.ok((select is_public from release_products where slug='acadamix'), 'Acadamix stays on the public website');

-- Who may do what
select pg_temp.act(:SCHOOL, false); set role authenticated;
select pg_temp.err($$select cc_products()$$, 'gateway_required', 'a school user cannot list products');
select pg_temp.err($$update release_products set name = 'x'$$, '%permission denied%', 'browsers cannot write the product table');
select pg_temp.act(:SCHOOL, true);
select pg_temp.err($$select cc_products()$$, 'not_platform_admin', 'a school admin is refused even with the gateway');
select pg_temp.act(:ANALYST);
select pg_temp.ok(jsonb_array_length(cc_products()->'products') = 1 and (cc_products()->>'can_manage')::boolean = false, 'every RADX admin role can see the product list');
select pg_temp.ok((pg_temp.prod('acadamix')->'customers'->>'total')::int = 1, 'Acadamix customers are counted from the school records');
select pg_temp.act(:PADMIN);
select pg_temp.err($$select cc_product_action('create','{"slug":"clinic","name":"RADX Clinic"}','automated test')$$, 'forbidden:products.manage', 'a Platform Administrator cannot add a product');
select pg_temp.act(:OWNER, true, 'aal1');
select pg_temp.err($$select cc_products()$$, 'mfa_required', 'the product list needs the second factor');

-- Super Owner adds a product
select pg_temp.act(:OWNER);
select pg_temp.err($$select cc_product_action('create','{"slug":"clinic","name":"RADX Clinic"}','')$$, '%reason%', 'every change needs a reason');
select pg_temp.ok((cc_product_action('create','{"slug":"clinic","name":"RADX Clinic","tagline":"Clinic records","customer_label":"Clinics","accent_color":"#0f766e"}','automated test')->>'is_public')::boolean = false, 'a new product starts hidden from the website');
select pg_temp.ok(pg_temp.prod('clinic')->>'status' = 'in_development' and pg_temp.prod('clinic')->'customers' = 'null'::jsonb, 'a new product is in development and reports no invented customer numbers');
select pg_temp.ok(not exists (select 1 from jsonb_array_elements(pg_temp.pub()->'products') x where x->>'slug' = 'clinic'), 'the hidden product is not on the public website');
select pg_temp.err($$select cc_product_action('create','{"slug":"clinic","name":"Again"}','automated test')$$, '%already exists%', 'the address name is unique');
select pg_temp.err($$select cc_product_action('create','{"slug":"Bad Slug","name":"Bad"}','automated test')$$, 'Check the values%', 'a wrong address name is refused');
select pg_temp.err($$select cc_product_action('create','{"slug":"shop","name":"Shop","app_url":"http://shop.example"}','automated test')$$, 'Check the values%', 'an app link without https is refused');
select pg_temp.err($$select cc_product_action('create','{"slug":"shop","name":"Shop","status":"sold"}','automated test')$$, 'Check the values%', 'an unknown status is refused');
select pg_temp.err($$select cc_product_action('delete','{"slug":"clinic"}','automated test')$$, 'Unknown action', 'products cannot be deleted');

-- Edit and retire
select pg_temp.ok(cc_product_action('update','{"slug":"clinic","status":"live","app_url":"https://clinic.example.com","launched_at":"2027-01-10"}','automated test')->>'status' = 'live', 'the Super Owner can change status and link');
reset role; update release_products set is_public = true where slug = 'clinic'; select pg_temp.act(:OWNER); set role authenticated;
select pg_temp.ok((cc_product_action('update','{"slug":"clinic","status":"retired"}','automated test')->>'is_public')::boolean = false, 'retiring a product hides it from the website');
select pg_temp.err($$select cc_product_action('update','{"slug":"acadamix","status":"retired"}','automated test')$$, '%cannot be retired%', 'Acadamix with live schools cannot be retired');
select pg_temp.err($$select cc_product_action('update','{"slug":"nope","name":"x"}','automated test')$$, 'Product not found', 'editing an unknown product fails');
reset role;
select pg_temp.ok((select count(*) from platform_audit_logs where action like 'product.%' and reason = 'automated test') = 3, 'every product change is in the audit log');
select pg_temp.ok((select count(*) from platform_audit_logs where action = 'product.update' and target_id = 'clinic' and previous_value->>'status' = 'live' and new_value->>'status' = 'retired') = 1, 'the audit log keeps the before and after');

-- Install button for any device
select pg_temp.ok((select x->'install'->>'url' = 'https://radx-os.vercel.app/install' and jsonb_array_length(x->'install'->'platforms') = 5 from jsonb_array_elements(pg_temp.pub()->'products') x where x->>'slug' = 'acadamix'), 'the website is told where Acadamix is installed from, for five kinds of devices');
select pg_temp.ok(pg_temp.pub()#>>'{pages,support}' is null or pg_temp.pub()#>>'{pages,support}' not like '%Windows computers only%', 'the website no longer says Windows only');
select pg_temp.ok((select draft #>> '{faq,0,a}' like 'Yes.%' and draft #>> '{installation,1,title}' = 'Choose Install' from website_pages where key = 'support'), 'the support page explains the new way to install');
select pg_temp.act(:OWNER); set role authenticated;
select pg_temp.ok(cc_product_action('update','{"slug":"acadamix","install_platforms":["windows","android"]}','device test')->>'install_url' = 'https://radx-os.vercel.app/install', 'the Super Owner chooses the devices, the address stays');
select pg_temp.ok((select x->'install'->'platforms' = '["windows","android"]' from jsonb_array_elements(pg_temp.pub()->'products') x where x->>'slug' = 'acadamix'), 'the website follows the choice');
select pg_temp.ok(cc_product_action('update','{"slug":"acadamix","tagline":"Same"}','device test')->'install_platforms' = '["windows","android"]', 'another edit keeps the devices');
select pg_temp.err($$select cc_product_action('update','{"slug":"acadamix","install_platforms":["toaster"]}','device test')$$, 'Check the values%', 'an unknown device is refused');
select pg_temp.err($$select cc_product_action('update','{"slug":"acadamix","install_url":"http://x.example"}','device test')$$, 'Check the values%', 'an install page without https is refused');
select pg_temp.ok(cc_product_action('update','{"slug":"acadamix","install_platforms":[]}','device test') is not null and (select x->'install' = 'null'::jsonb from jsonb_array_elements(pg_temp.pub()->'products') x where x->>'slug' = 'acadamix'), 'without devices the website shows no install button');
select pg_temp.act(:PADMIN);
select pg_temp.err($$select cc_product_action('update','{"slug":"acadamix","install_platforms":["windows"]}','device test')$$, 'forbidden:products.manage', 'a Platform Administrator cannot change the devices');
reset role;

-- Counting the devices
select pg_temp.act(:OWNER); set role authenticated;
select pg_temp.ok(pg_temp.prod('acadamix')->'installs' = '{"total":0,"last_30d":0,"since":null,"by_platform":{}}', 'no installs are invented');
select pg_temp.err($$select release_record_install('acadamix','ios')$$, '%permission denied%', 'a browser cannot count installs by itself');
select pg_temp.err($$select * from release_install_daily$$, '%permission denied%', 'browsers cannot read the table');
reset role; set role service_role;
select pg_temp.ok(release_record_install('acadamix','windows') and release_record_install('acadamix','windows') and release_record_install('acadamix','ios'), 'the service counts installs');
select pg_temp.ok(not release_record_install('acadamix','toaster') and not release_record_install('acadamix',null) and not release_record_install('nope','ios') and not release_record_install('clinic','ios'), 'unknown devices and products that are not offered are not counted');
reset role; insert into release_install_daily select current_date - 90, id, 'windows', 4 from release_products where slug = 'acadamix';
select pg_temp.act(:ANALYST); set role authenticated;
select pg_temp.ok((select x->>'total' = '7' and x->>'last_30d' = '3' and x->'by_platform' = '{"windows":6,"ios":1}' from (select pg_temp.prod('acadamix')->'installs' x) s), 'the product list shows the total, the last 30 days and each kind of device');
reset role;
