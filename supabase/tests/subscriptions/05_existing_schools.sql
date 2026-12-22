-- Schools that existed before subscriptions were introduced.
insert into auth.users(id, email) values ('00000000-0000-0000-0000-0000000000e1','old1@school.test'),('00000000-0000-0000-0000-0000000000e2','old2@school.test'),('00000000-0000-0000-0000-0000000000e3','old3@school.test');
insert into public.school_tenants(school_id, school_name, admin_user_id, admin_email, plan_code, plan_status, trial_started_at, trial_ends_at) values
 ('OLD1','Old Trial','00000000-0000-0000-0000-0000000000e1','old1@school.test','BASIC','trial', now() - interval '6 days', now() + interval '8 days'),
 ('OLD2','Old Pro','00000000-0000-0000-0000-0000000000e2','old2@school.test','PRO','active', now() - interval '30 days', now() - interval '16 days'),
 ('OLD3','Old Premium','00000000-0000-0000-0000-0000000000e3','old3@school.test','PREMIUM','pending_payment', null, null);
create table old_snapshot as select school_id, plan_code, plan_status, trial_started_at, trial_ends_at, subscription_ends_at from public.school_tenants;
