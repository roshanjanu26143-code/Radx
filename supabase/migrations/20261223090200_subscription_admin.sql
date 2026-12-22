-- Subscription, pricing and billing (3/3): RADX Control Center functions.
-- Every function checks the Control Center gateway, an active platform administrator, MFA and the role permission
-- (private.platform_require) and writes the hash-chained platform audit log.
--   subscriptions.manage = global catalogue and rules (Super Owner only by default)
--   billing.manage       = one school's subscription, offline payments and refunds
--   billing.read         = view

-- Monthly value of one subscription, in paise. Only plans that were really paid for count.
create or replace function private.cc_sub_monthly(s public.school_subscriptions)
returns numeric language sql stable security definer set search_path = '' as $$
 select case when s.billing_basis = 'paid' and private.sub_status(s) in ('active','past_due','grace_period','cancellation_scheduled') and s.interval_months > 0 then s.price_paise::numeric / s.interval_months else 0 end
  + coalesce((select sum(a.monthly_price_paise * a.quantity) from public.school_subscription_addons a where a.school_id = s.school_id and a.status = 'active' and a.billing_basis = 'paid' and (a.ends_at is null or a.ends_at > now())
      and private.sub_status(s) in ('active','past_due','grace_period','cancellation_scheduled')),0);
$$;

create or replace function public.cc_sub_overview(p_from text default null, p_to text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins; v_from timestamptz; v_to timestamptz; v_mrr numeric;
begin
 v := private.platform_require('billing.read');
 v_to := (coalesce(nullif(p_to,'')::date, (now() at time zone 'Asia/Kolkata')::date) + 1)::timestamp at time zone 'Asia/Kolkata';
 v_from := coalesce(nullif(p_from,'')::date::timestamp at time zone 'Asia/Kolkata', v_to - interval '365 days');
 if v_from >= v_to or v_to - v_from > interval '1100 days' then raise exception 'Choose a period of up to 3 years'; end if;
 select coalesce(sum(private.cc_sub_monthly(s)),0) into v_mrr from public.school_subscriptions s;
 return jsonb_build_object(
  'packages', (select jsonb_build_object('total', count(*), 'published', count(*) filter (where status = 'published' and (effective_from is null or effective_from <= now())), 'scheduled', count(*) filter (where status = 'published' and effective_from > now()),
     'draft', count(*) filter (where status = 'draft'), 'archived', count(*) filter (where status = 'archived')) from public.subscription_plans),
  'schools', (select jsonb_build_object('total', count(*), 'trial', count(*) filter (where st = 'trial'), 'active', count(*) filter (where st in ('active','cancellation_scheduled')), 'paying', count(*) filter (where basis = 'paid' and st in ('active','cancellation_scheduled','grace_period','past_due')),
     'grace', count(*) filter (where st in ('grace_period','past_due')), 'expired', count(*) filter (where st = 'expired'), 'cancelled', count(*) filter (where st = 'cancelled'), 'payment_pending', count(*) filter (where st = 'payment_pending'), 'suspended', count(*) filter (where st = 'suspended'),
     'not_enforced', count(*) filter (where enf = 'monitor')) from (select private.sub_status(s) st, s.billing_basis basis, s.enforcement enf from public.school_subscriptions s) x),
  'recurring', jsonb_build_object('mrr_paise', round(v_mrr), 'arr_paise', round(v_mrr * 12)),
  'renewals_30d', (select coalesce(jsonb_agg(jsonb_build_object('school_id', s.school_id, 'school_name', t.school_name, 'plan', p.code, 'ends_at', s.current_period_end, 'amount_paise', s.price_paise, 'cancelling', s.status = 'cancellation_scheduled') order by s.current_period_end), '[]')
     from public.school_subscriptions s join public.school_tenants t on t.school_id = s.school_id join public.subscription_plans p on p.id = s.plan_id where s.current_period_end between now() and now() + interval '30 days'),
  'distribution', (select coalesce(jsonb_agg(jsonb_build_object('code', p.code, 'name', vv.name, 'schools', n.n, 'paying', n.paying, 'mrr_paise', round(n.m)) order by p.sort_order), '[]') from public.subscription_plans p join public.subscription_plan_versions vv on vv.id = p.current_version_id
     join lateral (select count(*) n, count(*) filter (where s.billing_basis = 'paid' and private.sub_status(s) in ('active','cancellation_scheduled','grace_period','past_due')) paying, coalesce(sum(private.cc_sub_monthly(s)),0) m from public.school_subscriptions s where s.plan_id = p.id) n on true),
  'trial_conversion', (select jsonb_build_object('started', count(*), 'converted', count(*) filter (where exists (select 1 from public.plan_change_history c where c.school_id = h.school_id and c.change_type = 'trial_converted')))
     from public.plan_change_history h where h.change_type = 'trial_started' and h.created_at >= v_from and h.created_at < v_to),
  'changes', (select coalesce(jsonb_object_agg(change_type, n), '{}') from (select change_type, count(*) n from public.plan_change_history where created_at >= v_from and created_at < v_to group by 1) x),
  'churn', (select jsonb_build_object('cancelled', count(*) filter (where event_type = 'subscription.cancelled'), 'expired', count(*) filter (where event_type = 'subscription.expired')) from public.subscription_events where created_at >= v_from and created_at < v_to),
  'renewal_success', (select jsonb_build_object('renewed', count(*) filter (where event_type = 'renewal.completed'), 'lost', count(*) filter (where event_type in ('subscription.expired','subscription.cancelled'))) from public.subscription_events where created_at >= v_from and created_at < v_to),
  'collected', (select jsonb_build_object('gross_paise', coalesce(sum(coalesce(amount_paise, round(amount*100)::bigint)) filter (where status in ('captured','refunded','partially_refunded')),0), 'refunded_paise', coalesce(sum(refunded_paise),0),
     'payments', count(*) filter (where status in ('captured','refunded','partially_refunded')), 'failed', count(*) filter (where status = 'failed'), 'needs_review', count(*) filter (where needs_review), 'offline_paise', coalesce(sum(amount_paise) filter (where provider = 'offline'),0))
     from public.platform_payments where created_at >= v_from and created_at < v_to),
  'tax_paise', (select coalesce(sum(case doc_type when 'invoice' then 1 else -1 end * (cgst_paise+sgst_paise+igst_paise)),0) from public.subscription_invoices where issued_at >= v_from and issued_at < v_to),
  'by_month', (select coalesce(jsonb_agg(jsonb_build_object('month', m, 'collected', round((g - r)/100.0,2), 'refunded', round(r/100.0,2)) order by m), '[]') from (select to_char(created_at at time zone 'Asia/Kolkata','YYYY-MM') m, sum(coalesce(amount_paise, round(amount*100)::bigint)) g, sum(refunded_paise) r
     from public.platform_payments where status in ('captured','refunded','partially_refunded') and created_at >= v_from and created_at < v_to group by 1) x),
  'by_package', (select coalesce(jsonb_agg(jsonb_build_object('name', nm, 'type', ty, 'amount_paise', amt) order by amt desc), '[]') from (
     select l->>'name' nm, l->>'type' ty, sum((l->>'amount_paise')::bigint) amt from public.subscription_invoices i, jsonb_array_elements(i.lines) l where i.doc_type = 'invoice' and i.issued_at >= v_from and i.issued_at < v_to group by 1,2) x),
  'provider', (select to_jsonb(i) from public.platform_integrations i where i.provider = 'razorpay'),
  'from', v_from, 'to', v_to - interval '1 second');
end; $$;

create or replace function private.cc_sub_version_doc(p_version uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
 select to_jsonb(v) || jsonb_build_object(
  'prices', (select coalesce(jsonb_agg(to_jsonb(p) - 'version_id' order by p.months, p.billing_interval), '[]') from public.subscription_plan_prices p where p.version_id = v.id),
  'features', (select coalesce(jsonb_object_agg(feature_key, is_enabled), '{}') from public.subscription_plan_features where version_id = v.id),
  'limits', (select coalesce(jsonb_object_agg(limit_key, limit_value), '{}') from public.subscription_plan_limits where version_id = v.id))
 from public.subscription_plan_versions v where v.id = p_version;
$$;
create or replace function public.cc_sub_catalog()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require('billing.read');
 return jsonb_build_object(
  'plans', (select coalesce(jsonb_agg(to_jsonb(p) || jsonb_build_object(
     'state', case when p.status = 'published' and p.effective_from > now() then 'scheduled' when p.status = 'published' and p.effective_until <= now() then 'ended' else p.status end,
     'current', private.cc_sub_version_doc(p.current_version_id),
     'draft', (select private.cc_sub_version_doc(d.id) from public.subscription_plan_versions d where d.plan_id = p.id and d.status = 'draft'),
     'versions', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'version_no', x.version_no, 'status', x.status, 'name', x.name, 'change_note', x.change_note, 'published_at', x.published_at,
        'schools', (select count(*) from public.school_subscriptions s where s.plan_version_id = x.id)) order by x.version_no desc), '[]') from public.subscription_plan_versions x where x.plan_id = p.id),
     'schools', (select count(*) from public.school_subscriptions s where s.plan_id = p.id)) order by p.sort_order, p.code), '[]') from public.subscription_plans p),
  'addons', (select coalesce(jsonb_agg(to_jsonb(a) || jsonb_build_object('current', to_jsonb(av), 'schools', (select count(*) from public.school_subscription_addons s where s.addon_id = a.id and s.status = 'active')) order by a.sort_order, a.code), '[]')
     from public.subscription_addons a left join public.subscription_addon_versions av on av.id = a.current_version_id),
  'modules', (select jsonb_agg(to_jsonb(m) || jsonb_build_object('features', (select coalesce(jsonb_agg(to_jsonb(f) order by f.sort_order), '[]') from public.subscription_feature_catalog f where f.module_key = m.module_key)) order by m.sort_order) from public.subscription_modules m),
  'limits', (select jsonb_agg(to_jsonb(l) order by l.sort_order) from public.subscription_limit_catalog l),
  'settings', (select to_jsonb(s) from public.subscription_settings s where id),
  'price_history', (select coalesce(jsonb_agg(to_jsonb(h) || jsonb_build_object('admin', (select email from public.platform_admins a where a.user_id = h.changed_by)) order by h.id desc), '[]') from (select * from public.subscription_price_history order by id desc limit 200) h));
end; $$;

-- Writes one draft document (name, prices, features, limits). Unknown keys are refused.
create or replace function private.cc_sub_write_draft(p_version uuid, d jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare k text; x jsonb; m int;
begin
 for k in select jsonb_object_keys(d) loop
  if k not in ('name','description','icon','labels','highlights','currency','gst_rate_bp','trial_days','trial_eligible','renewal_allowed','prices','features','limits','change_note') then raise exception 'Unknown package field: %', left(k,40); end if;
 end loop;
 update public.subscription_plan_versions set name = coalesce(nullif(btrim(d->>'name'),''), name), description = coalesce(left(d->>'description',400), description), icon = coalesce(left(d->>'icon',30), icon),
  labels = case when d ? 'labels' then array(select left(y,40) from jsonb_array_elements_text(d->'labels') y limit 6) else labels end,
  highlights = case when d ? 'highlights' then array(select left(y,120) from jsonb_array_elements_text(d->'highlights') y limit 12) else highlights end,
  currency = coalesce(d->>'currency', currency), gst_rate_bp = coalesce((d->>'gst_rate_bp')::int, gst_rate_bp), trial_days = case when d ? 'trial_days' then (d->>'trial_days')::int else trial_days end,
  trial_eligible = coalesce((d->>'trial_eligible')::boolean, trial_eligible), renewal_allowed = coalesce((d->>'renewal_allowed')::boolean, renewal_allowed), change_note = coalesce(left(d->>'change_note',300), change_note)
 where id = p_version and status = 'draft';
 if not found then raise exception 'This package has no draft to edit'; end if;
 if d ? 'prices' then
  delete from public.subscription_plan_prices where version_id = p_version;
  for x in select * from jsonb_array_elements(d->'prices') loop
   m := case x->>'billing_interval' when 'monthly' then 1 when 'quarterly' then 3 when 'half_yearly' then 6 when 'yearly' then 12 else (x->>'months')::int end;
   if (x->>'amount_paise') ~ '[^0-9]' or (x->>'promo_amount_paise') ~ '[^0-9]' then raise exception 'Prices must be whole paise'; end if;
   insert into public.subscription_plan_prices(version_id, billing_interval, months, is_enabled, amount_paise, discount_bp, promo_amount_paise, promo_starts_at, promo_ends_at)
   values (p_version, x->>'billing_interval', coalesce(m,12), coalesce((x->>'is_enabled')::boolean,false), (x->>'amount_paise')::bigint, coalesce((x->>'discount_bp')::int,0), (x->>'promo_amount_paise')::bigint, (x->>'promo_starts_at')::timestamptz, (x->>'promo_ends_at')::timestamptz);
  end loop;
 end if;
 if d ? 'features' then
  if exists (select 1 from jsonb_object_keys(d->'features') f where not exists (select 1 from public.subscription_feature_catalog c where c.feature_key = f)) then raise exception 'Unknown feature in the package'; end if;
  insert into public.subscription_plan_features(version_id, feature_key, is_enabled) select p_version, key, value::boolean from jsonb_each_text(d->'features')
  on conflict (version_id, feature_key) do update set is_enabled = excluded.is_enabled;
 end if;
 if d ? 'limits' then
  if exists (select 1 from jsonb_object_keys(d->'limits') f where not exists (select 1 from public.subscription_limit_catalog c where c.limit_key = f)) then raise exception 'Unknown limit in the package'; end if;
  insert into public.subscription_plan_limits(version_id, limit_key, limit_value, is_unlimited) select p_version, key, value::bigint, value is null from jsonb_each_text(d->'limits')
  on conflict (version_id, limit_key) do update set limit_value = excluded.limit_value, is_unlimited = excluded.is_unlimited;
 end if;
end; $$;
create or replace function private.cc_sub_new_draft(p_plan uuid, p_from uuid, p_admin uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
 select id into v_id from public.subscription_plan_versions where plan_id = p_plan and status = 'draft';
 if v_id is not null then return v_id; end if;
 insert into public.subscription_plan_versions(plan_id, version_no, name, description, icon, labels, highlights, currency, gst_rate_bp, trial_days, trial_eligible, renewal_allowed, created_by)
 select p_plan, coalesce((select max(version_no) from public.subscription_plan_versions where plan_id = p_plan),0) + 1, name, description, icon, labels, highlights, currency, gst_rate_bp, trial_days, trial_eligible, renewal_allowed, p_admin
 from public.subscription_plan_versions where id = p_from returning id into v_id;
 insert into public.subscription_plan_prices select v_id, billing_interval, months, is_enabled, amount_paise, discount_bp, promo_amount_paise, promo_starts_at, promo_ends_at from public.subscription_plan_prices where version_id = p_from;
 insert into public.subscription_plan_features select v_id, feature_key, is_enabled from public.subscription_plan_features where version_id = p_from;
 insert into public.subscription_plan_limits select v_id, limit_key, limit_value, is_unlimited from public.subscription_plan_limits where version_id = p_from;
 return v_id;
end; $$;

create or replace function public.cc_sub_plan_action(p_action text, p_params jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; p public.subscription_plans; d public.subscription_plan_versions; o uuid; v_prev jsonb; v_new jsonb; v_id uuid; v_code text; r record; n int := 0; cfg public.subscription_settings; v_mode text; v_sort int := 0;
begin
 v := private.platform_require('subscriptions.manage'); v_reason := private.platform_need_reason(p_reason);
 select * into cfg from public.subscription_settings where id;
 if p_action not in ('create','reorder') then
  select * into p from public.subscription_plans where code = p_params->>'code' for update;
  if p.id is null then raise exception 'Package not found'; end if;
  v_prev := to_jsonb(p);
 end if;
 if p_action in ('create','duplicate') then
  v_code := upper(btrim(p_params->>'new_code'));
  if v_code is null or v_code !~ '^[A-Z][A-Z0-9_]{1,29}$' then raise exception 'Package code must be 2 to 30 capital letters, numbers or _'; end if;
  if exists (select 1 from public.subscription_plans where code = v_code) then raise exception 'This package code is already used'; end if;
  insert into public.subscription_plans(code, category, sort_order, created_by) values (v_code, coalesce(p_params->>'category', case when p.category = 'trial' then 'standard' else p.category end, 'standard'), coalesce((select max(sort_order) from public.subscription_plans),0) + 1, v.user_id) returning id into v_id;
  if p_action = 'duplicate' then
   o := private.cc_sub_new_draft(v_id, coalesce((select id from public.subscription_plan_versions where plan_id = p.id and status = 'draft'), p.current_version_id), v.user_id);
   update public.subscription_plan_versions set name = left(coalesce(nullif(btrim(p_params->>'name'),''), name||' copy'),80) where id = o;
  else
   insert into public.subscription_plan_versions(plan_id, version_no, name, created_by) values (v_id, 1, coalesce(nullif(btrim(p_params->>'name'),''),'New package'), v.user_id) returning id into o;
   insert into public.subscription_plan_prices(version_id, billing_interval, months) values (o,'monthly',1),(o,'quarterly',3),(o,'half_yearly',6),(o,'yearly',12);
   insert into public.subscription_plan_features(version_id, feature_key, is_enabled) select o, feature_key, false from public.subscription_feature_catalog;
   insert into public.subscription_plan_limits(version_id, limit_key, limit_value) select o, limit_key, 0 from public.subscription_limit_catalog;
  end if;
  v_new := jsonb_build_object('code', v_code);
 elsif p_action = 'save_draft' then
  o := private.cc_sub_new_draft(p.id, p.current_version_id, v.user_id);
  v_prev := private.cc_sub_version_doc(o);
  perform private.cc_sub_write_draft(o, p_params->'doc');
  v_new := private.cc_sub_version_doc(o);
 elsif p_action = 'discard_draft' then
  if p.current_version_id is null then raise exception 'A package that was never published is removed with Archive'; end if;
  delete from public.subscription_plan_versions where plan_id = p.id and status = 'draft';
 elsif p_action = 'publish' then
  select * into d from public.subscription_plan_versions where plan_id = p.id and status = 'draft';
  if d.id is null and p.current_version_id is null then raise exception 'There is nothing to publish'; end if;
  if d.id is not null then
   if d.gst_rate_bp is null then raise exception 'Set the GST rate'; end if;
   if exists (select 1 from public.subscription_limit_catalog c where not exists (select 1 from public.subscription_plan_limits l where l.version_id = d.id and l.limit_key = c.limit_key)) then raise exception 'Set every limit (a number, or Unlimited) before publishing'; end if;
   if p.category = 'standard' and not exists (select 1 from public.subscription_plan_prices where version_id = d.id and is_enabled) then raise exception 'Turn on at least one billing period with a price'; end if;
   if p.category = 'trial' and d.trial_days is null then raise exception 'Set the number of trial days'; end if;
   o := p.current_version_id;
   insert into public.subscription_price_history(item_type, item_code, version_no, billing_interval, old_amount_paise, new_amount_paise, changed_by, reason)
   select 'plan', p.code, d.version_no, a.billing_interval, b.amount_paise, a.amount_paise, v.user_id, v_reason
   from (select * from public.subscription_plan_prices where version_id = d.id and is_enabled) a full join (select * from public.subscription_plan_prices where version_id = o and is_enabled) b using (billing_interval)
   where a.amount_paise is distinct from b.amount_paise and a.billing_interval is not null;
   insert into public.subscription_price_history(item_type, item_code, version_no, billing_interval, old_amount_paise, new_amount_paise, changed_by, reason)
   select 'plan', p.code, d.version_no, b.billing_interval, b.amount_paise, null, v.user_id, v_reason from public.subscription_plan_prices b where b.version_id = o and b.is_enabled
    and not exists (select 1 from public.subscription_plan_prices a where a.version_id = d.id and a.is_enabled and a.billing_interval = b.billing_interval);
   if o is not null then update public.subscription_plan_versions set status = 'superseded' where id = o and status = 'published'; end if;
   update public.subscription_plan_versions set status = 'published', published_at = now(), published_by = v.user_id where id = d.id;
  end if;
  update public.subscription_plans set status = 'published', current_version_id = coalesce(d.id, current_version_id), updated_at = now(),
   effective_from = case when p_params ? 'effective_from' then (p_params->>'effective_from')::timestamptz else effective_from end where id = p.id returning to_jsonb(subscription_plans.*) into v_new;
  perform private.sub_sync_legacy_catalog(p.id);
 elsif p_action in ('unpublish','archive','restore','activate','deactivate') then
  if p.code = cfg.trial_plan_code and p_action in ('unpublish','archive','deactivate') and cfg.trial_enabled then raise exception 'This package is used for free trials. Choose another trial package first.'; end if;
  update public.subscription_plans set status = case p_action when 'unpublish' then 'draft' when 'archive' then 'archived' when 'restore' then 'draft' else status end,
   is_active = case p_action when 'activate' then true when 'deactivate' then false else is_active end, updated_at = now() where id = p.id returning to_jsonb(subscription_plans.*) into v_new;
 elsif p_action = 'set_meta' then
  if coalesce((p_params->>'is_recommended')::boolean, false) then update public.subscription_plans set is_recommended = false where is_recommended; end if;
  update public.subscription_plans set category = coalesce(p_params->>'category', category), visibility = coalesce(p_params->>'visibility', visibility), is_recommended = coalesce((p_params->>'is_recommended')::boolean, is_recommended),
   sort_order = coalesce((p_params->>'sort_order')::int, sort_order), effective_from = case when p_params ? 'effective_from' then (p_params->>'effective_from')::timestamptz else effective_from end,
   effective_until = case when p_params ? 'effective_until' then (p_params->>'effective_until')::timestamptz else effective_until end, updated_at = now() where id = p.id returning to_jsonb(subscription_plans.*) into v_new;
 elsif p_action = 'reorder' then
  for r in select value as code from jsonb_array_elements_text(p_params->'codes') loop v_sort := v_sort + 1; update public.subscription_plans set sort_order = v_sort, updated_at = now() where code = r.code; end loop;
  v_new := p_params->'codes';
 elsif p_action = 'migrate' then
  -- Moves schools from older versions of this package to the current one. Only ever started here, never by publishing.
  v_mode := p_params->>'mode';
  if v_mode not in ('at_renewal','now') then raise exception 'Choose when the change applies'; end if;
  if p.status <> 'published' then raise exception 'Publish the package first'; end if;
  for r in select s.*, t.school_name from public.school_subscriptions s join public.school_tenants t on t.school_id = s.school_id where s.plan_id = p.id and s.plan_version_id <> p.current_version_id
     and (p_params->>'school_id' is null or s.school_id = p_params->>'school_id') for update of s loop
   if v_mode = 'at_renewal' and r.current_period_end is not null then
    update public.school_subscriptions set pending_plan_id = p.id, pending_version_id = p.current_version_id, pending_interval = r.billing_interval, pending_source = 'radx', pending_not_before = now() + make_interval(days => cfg.price_change_notice_days) where id = r.id and pending_source is distinct from 'school';
    perform private.sub_notify(r.school_id, 'price_change', 'warning', 'Your plan changes at renewal', 'New terms for '||(select name from public.subscription_plan_versions where id = p.current_version_id)||' apply to renewals from '||to_char(greatest(r.current_period_end, now() + make_interval(days => cfg.price_change_notice_days)) at time zone 'Asia/Kolkata','DD Mon YYYY')
      ||'. Until then nothing changes.'||coalesce(' New price: '||r.currency||' '||to_char((private.sub_plan_price(r.school_id, p.current_version_id, r.billing_interval)->>'net_paise')::bigint/100.0,'FM9999999990.00')||' before tax.',''), 'migrate:'||r.id||':'||p.current_version_id);
   else
    -- applies features and limits now; the price already paid for the current period is not touched
    update public.school_subscriptions set plan_version_id = p.current_version_id where id = r.id;
    insert into public.plan_change_history(school_id, change_type, from_version_id, to_version_id, from_price_paise, to_price_paise, from_months, to_months, actor_type, actor_id, note) values (r.school_id, 'version_change', r.plan_version_id, p.current_version_id, r.price_paise, r.price_paise, r.interval_months, r.interval_months, 'radx', v.user_id, v_reason);
    perform private.sub_notify(r.school_id, 'subscription_changed', 'info', 'Your plan was updated by RADX', 'See what is included in Subscription & Billing.', 'migrated:'||r.id||':'||p.current_version_id);
   end if;
   perform private.sub_event(r.school_id, 'version.migration', 'radx', v.user_id, jsonb_build_object('mode', v_mode, 'plan', p.code)); n := n + 1;
  end loop;
  v_new := jsonb_build_object('mode', v_mode, 'schools', n);
 else raise exception 'Unknown package action'; end if;
 perform private.platform_audit(v, 'subscription.package_'||p_action, 'package', coalesce(v_code, p.code, 'all'), p_params->>'school_id', v_prev, v_new, v_reason);
 return jsonb_build_object('ok', true, 'code', coalesce(v_code, p.code), 'result', case when p_action = 'migrate' then v_new end);
end; $$;

create or replace function public.cc_sub_addon_action(p_action text, p_params jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; a public.subscription_addons; o public.subscription_addon_versions; v_id uuid; v_code text; d jsonb := p_params->'doc'; v_prev jsonb;
begin
 v := private.platform_require('subscriptions.manage'); v_reason := private.platform_need_reason(p_reason);
 v_code := upper(btrim(p_params->>'code'));
 select * into a from public.subscription_addons where code = v_code for update;
 v_prev := to_jsonb(a);
 if p_action = 'save' then
  if a.id is null then insert into public.subscription_addons(code, sort_order, created_by) values (v_code, coalesce((select max(sort_order) from public.subscription_addons),0)+1, v.user_id) returning * into a; end if;
  select * into o from public.subscription_addon_versions where id = a.current_version_id;
  if exists (select 1 from jsonb_each(coalesce(d->'grant_limits','{}')) g where not exists (select 1 from public.subscription_limit_catalog c where c.limit_key = g.key) or (g.value#>>'{}') !~ '^[0-9]{1,15}$') then raise exception 'Unknown limit in the add-on'; end if;
  if exists (select 1 from jsonb_array_elements_text(coalesce(d->'grant_features','[]')) g where not exists (select 1 from public.subscription_feature_catalog c where c.feature_key = g)) then raise exception 'Unknown feature in the add-on'; end if;
  if (d->>'monthly_price_paise') ~ '[^0-9]' then raise exception 'Prices must be whole paise'; end if;
  insert into public.subscription_addon_versions(addon_id, version_no, name, description, monthly_price_paise, allowed_intervals, gst_rate_bp, max_quantity, eligible_plan_codes, grant_limits, grant_features, created_by)
  values (a.id, coalesce(o.version_no,0)+1, btrim(d->>'name'), coalesce(left(d->>'description',300),''), (d->>'monthly_price_paise')::bigint,
   case when d ? 'allowed_intervals' then array(select jsonb_array_elements_text(d->'allowed_intervals')) else '{monthly,quarterly,half_yearly,yearly,custom}' end,
   coalesce((d->>'gst_rate_bp')::int,1800), coalesce((d->>'max_quantity')::int,10), array(select jsonb_array_elements_text(coalesce(d->'eligible_plan_codes','[]'))), coalesce(d->'grant_limits','{}'), array(select jsonb_array_elements_text(coalesce(d->'grant_features','[]'))), v.user_id) returning id into v_id;
  update public.subscription_addons set current_version_id = v_id, updated_at = now() where id = a.id;
  if o.monthly_price_paise is distinct from (d->>'monthly_price_paise')::bigint then insert into public.subscription_price_history(item_type, item_code, version_no, billing_interval, old_amount_paise, new_amount_paise, changed_by, reason) values ('addon', a.code, coalesce(o.version_no,0)+1, 'monthly', o.monthly_price_paise, (d->>'monthly_price_paise')::bigint, v.user_id, v_reason); end if;
 elsif a.id is null then raise exception 'Add-on not found';
 elsif p_action in ('publish','unpublish','archive','activate','deactivate') then
  update public.subscription_addons set status = case p_action when 'publish' then 'published' when 'unpublish' then 'draft' when 'archive' then 'archived' else status end,
   is_active = case p_action when 'activate' then true when 'deactivate' then false else is_active end, updated_at = now() where id = a.id;
 else raise exception 'Unknown add-on action'; end if;
 perform private.platform_audit(v, 'subscription.addon_'||p_action, 'addon', v_code, null, v_prev, coalesce(d, jsonb_build_object('action', p_action)), v_reason);
 return jsonb_build_object('ok', true);
end; $$;

create or replace function public.cc_sub_settings_update(p_params jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; s public.subscription_settings; n public.subscription_settings; k text;
begin
 v := private.platform_require('subscriptions.manage'); v_reason := private.platform_need_reason(p_reason);
 select * into s from public.subscription_settings where id for update;
 for k in select jsonb_object_keys(p_params) loop if not to_jsonb(s) ? k or k in ('id','updated_by','updated_at') then raise exception 'Unknown setting: %', left(k,40); end if; end loop;
 n := jsonb_populate_record(s, p_params);
 if not exists (select 1 from public.subscription_plans where code = n.trial_plan_code and category = 'trial' and current_version_id is not null) then raise exception 'Choose a published trial package'; end if;
 if exists (select 1 from unnest(n.expiry_allowed_features) f where not exists (select 1 from public.subscription_feature_catalog c where c.feature_key = f)) then raise exception 'Unknown feature in the expiry list'; end if;
 update public.subscription_settings set trial_enabled = n.trial_enabled, trial_plan_code = n.trial_plan_code, trial_conversion = n.trial_conversion, trial_reminder_days = n.trial_reminder_days, max_trial_extension_days = n.max_trial_extension_days, grace_days = n.grace_days,
  renewal_window_days = n.renewal_window_days, renewal_reminder_days = n.renewal_reminder_days, price_change_notice_days = n.price_change_notice_days, proration_enabled = n.proration_enabled, expiry_mode = n.expiry_mode, expiry_allowed_features = n.expiry_allowed_features,
  usage_warn_percent = n.usage_warn_percent, inactive_statuses = array(select lower(btrim(x)) from unnest(n.inactive_statuses) x where btrim(x) <> ''), default_enforcement = n.default_enforcement, gst_enabled = n.gst_enabled, seller_legal_name = n.seller_legal_name, seller_gstin = nullif(upper(btrim(n.seller_gstin)),''),
  seller_address = n.seller_address, seller_state = n.seller_state, sac_code = nullif(btrim(n.sac_code),''), invoice_prefix = n.invoice_prefix, credit_note_prefix = n.credit_note_prefix, invoice_footer = left(n.invoice_footer,300), notifications = n.notifications, updated_by = v.user_id, updated_at = now() where id;
 perform private.platform_audit(v, 'subscription.settings_updated', 'subscription_settings', 'global', null, (select jsonb_object_agg(key, value) from jsonb_each(to_jsonb(s)) where p_params ? key), p_params, v_reason);
 return jsonb_build_object('ok', true);
end; $$;

create or replace function public.cc_sub_schools()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require('billing.read');
 return (select coalesce(jsonb_agg(jsonb_build_object('school_id', s.school_id, 'school_name', t.school_name, 'plan_code', p.code, 'plan_name', pv.name, 'version_no', pv.version_no, 'latest_version', s.plan_version_id = p.current_version_id, 'status', private.sub_status(s), 'interval', s.billing_interval,
   'price_paise', s.price_paise, 'basis', s.billing_basis, 'ends_at', case when s.status = 'trial' then s.trial_ends_at else s.current_period_end end, 'enforcement', s.enforcement, 'students', private.sub_used(s.school_id,'students'),
   'student_limit', (private.sub_entitlements(s.school_id)->'limits'->'students'->>'value')::bigint) order by t.school_name), '[]')
  from public.school_subscriptions s join public.school_tenants t on t.school_id = s.school_id join public.subscription_plans p on p.id = s.plan_id join public.subscription_plan_versions pv on pv.id = s.plan_version_id);
end; $$;
create or replace function public.cc_sub_school(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins; s public.school_subscriptions;
begin
 v := private.platform_require('billing.read');
 select * into s from public.school_subscriptions where school_id = p_school_id;
 if s.id is null then raise exception 'School not found'; end if;
 return jsonb_build_object('school', (select jsonb_build_object('school_id', t.school_id, 'school_name', t.school_name, 'city', t.city_town, 'state', t.state) from public.school_tenants t where t.school_id = p_school_id),
  'subscription', to_jsonb(s) || jsonb_build_object('real_status', private.sub_status(s)), 'entitlements', private.sub_entitlements(p_school_id), 'usage', private.sub_usage(p_school_id),
  'custom', (select coalesce(jsonb_agg(to_jsonb(c) order by c.created_at desc), '[]') from public.custom_school_entitlements c where c.school_id = p_school_id),
  'negotiated', (select coalesce(jsonb_agg(to_jsonb(n) || jsonb_build_object('plan_code', p.code) order by n.created_at desc), '[]') from public.subscription_negotiated_prices n join public.subscription_plans p on p.id = n.plan_id where n.school_id = p_school_id),
  'discounts', (select coalesce(jsonb_agg(to_jsonb(d) order by d.created_at desc), '[]') from public.platform_discounts d where d.school_id = p_school_id),
  'billing_profile', (select to_jsonb(b) from public.subscription_billing_profiles b where b.school_id = p_school_id),
  'payments', private.sub_payment_rows(p_school_id, 100),
  'invoices', (select coalesce(jsonb_agg(to_jsonb(i) order by i.issued_at desc), '[]') from public.subscription_invoices i where i.school_id = p_school_id),
  'changes', (select coalesce(jsonb_agg(to_jsonb(h) || jsonb_build_object('from_name', (select name||' v'||version_no from public.subscription_plan_versions where id = h.from_version_id), 'to_name', (select name||' v'||version_no from public.subscription_plan_versions where id = h.to_version_id)) order by h.id desc), '[]') from public.plan_change_history h where h.school_id = p_school_id),
  'events', (select coalesce(jsonb_agg(to_jsonb(e) order by e.id desc), '[]') from (select * from public.subscription_events where school_id = p_school_id order by id desc limit 100) e));
end; $$;

create or replace function public.cc_sub_school_action(p_school_id text, p_action text, p_params jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; s public.school_subscriptions; n public.school_subscriptions; cfg public.subscription_settings; p public.subscription_plans; a public.subscription_addons; av public.subscription_addon_versions; at public.subscription_payment_attempts;
        v_new jsonb; q jsonb; v_price bigint; v_months int; v_end timestamptz; v_days int; v_note text; r jsonb;
begin
 v := private.platform_require('billing.manage'); v_reason := private.platform_need_reason(p_reason);
 select * into s from public.school_subscriptions where school_id = p_school_id for update;
 if s.id is null then raise exception 'School not found'; end if;
 select * into cfg from public.subscription_settings where id;
 if p_action = 'assign_plan' then
  -- given by RADX without an online payment; counted as complimentary, never as revenue
  select * into p from public.subscription_plans where code = p_params->>'plan_code';
  if p.id is null or p.current_version_id is null then raise exception 'Choose a published package'; end if;
  if p.category = 'trial' then raise exception 'Use Extend trial for trial schools'; end if;
  v_end := (p_params->>'ends_at')::timestamptz;
  if v_end is null or v_end <= now() or v_end > now() + interval '5 years' then raise exception 'Choose an end date within the next 5 years'; end if;
  update public.school_subscriptions set plan_id = p.id, plan_version_id = p.current_version_id, status = 'active', billing_basis = 'complimentary', billing_interval = null, interval_months = null, price_paise = 0, period_paid_paise = 0,
   current_period_start = now(), current_period_end = v_end, grace_ends_at = null, cancel_requested_at = null, cancelled_at = null, pending_plan_id = null, pending_version_id = null, pending_interval = null, pending_source = null, pending_not_before = null where id = s.id returning * into n;
  insert into public.plan_change_history(school_id, change_type, from_version_id, to_version_id, from_price_paise, to_price_paise, from_months, actor_type, actor_id, note) values (p_school_id, 'admin_change', s.plan_version_id, n.plan_version_id, s.price_paise, 0, s.interval_months, 'radx', v.user_id, v_reason);
  perform private.sub_notify(p_school_id, 'subscription_changed', 'info', 'RADX changed your plan', 'Your plan is active until '||to_char(v_end at time zone 'Asia/Kolkata','DD Mon YYYY')||'.', 'assign:'||s.id||':'||extract(epoch from now())::bigint);
 elsif p_action = 'record_payment' then
  -- bank transfer, cheque or cash that RADX has already received
  if length(btrim(coalesce(p_params->>'reference',''))) < 4 then raise exception 'Enter the bank reference (UTR), cheque number or receipt number'; end if;
  if not coalesce((p_params->>'confirmed')::boolean, false) then raise exception 'Confirm that the money has been received'; end if;
  if exists (select 1 from public.platform_payments where provider = 'offline' and provider_payment_id = upper(btrim(p_params->>'reference'))) then raise exception 'This reference is already recorded'; end if;
  q := private.sub_quote(p_school_id, p_params->>'plan_code', p_params->>'interval', case when p_params ? 'addons' then p_params->'addons' end, null, true);
  if (p_params->>'amount_paise')::bigint is distinct from (q->>'total_paise')::bigint then raise exception 'The amount received must be %. To accept another amount, set an agreed price first.', to_char((q->>'total_paise')::bigint/100.0,'FM9999999990.00'); end if;
  insert into public.subscription_payment_attempts(school_id, kind, provider, provider_order_id, quote, amount_paise, currency, created_by) values (p_school_id, q->>'kind', 'offline', 'OFF-'||gen_random_uuid(), q, (q->>'total_paise')::bigint, q->>'currency', v.user_id) returning * into at;
  r := private.sub_settle(at.provider_order_id, upper(btrim(p_params->>'reference')), at.amount_paise, at.currency, coalesce(left(p_params->>'method',40),'bank transfer'), null, v.user_id);
  if r->>'result' <> 'activated' then raise exception 'The payment could not be applied: %', r->>'result'; end if;
  v_new := r || jsonb_build_object('quote', q);
 elsif p_action = 'extend' then
  v_days := (p_params->>'days')::int;
  if s.status = 'trial' or (s.billing_basis = 'none' and s.trial_started_at is not null) then
   if v_days is null or v_days < 1 or v_days > cfg.max_trial_extension_days then raise exception 'A trial can be extended by 1 to % days', cfg.max_trial_extension_days; end if;
   update public.school_subscriptions set status = 'trial', trial_ends_at = greatest(coalesce(trial_ends_at, now()), now()) + make_interval(days => v_days) where id = s.id returning * into n;
  else
   if v_days is null or v_days < 1 or v_days > 730 then raise exception 'Enter 1 to 730 days'; end if;
   if s.current_period_end is null then raise exception 'This plan has no end date'; end if;
   update public.school_subscriptions set status = 'active', current_period_end = greatest(current_period_end, now()) + make_interval(days => v_days), grace_ends_at = null, cancel_requested_at = null where id = s.id returning * into n;
   update public.school_subscription_addons set ends_at = n.current_period_end, updated_at = now() where school_id = p_school_id and status = 'active' and ends_at is not null;
  end if;
  perform private.sub_notify(p_school_id, 'subscription_changed', 'success', 'RADX extended your access', 'New end date: '||to_char(coalesce(case when n.status = 'trial' then n.trial_ends_at end, n.current_period_end) at time zone 'Asia/Kolkata','DD Mon YYYY')||'.', 'extend:'||s.id||':'||extract(epoch from now())::bigint);
 elsif p_action = 'temporary_access' then
  v_end := (p_params->>'until')::timestamptz;
  if v_end is not null and (v_end <= now() or v_end > now() + interval '180 days') then raise exception 'Temporary access can last up to 180 days'; end if;
  update public.school_subscriptions set access_until = v_end where id = s.id returning * into n;
 elsif p_action = 'set_status' then
  if p_params->>'status' not in ('suspended','active','cancelled','expired') then raise exception 'Invalid status'; end if;
  if p_params->>'status' = 'active' and s.status not in ('suspended','cancellation_scheduled') then raise exception 'Use Give plan, Record payment or Extend to reactivate'; end if;
  update public.school_subscriptions set status = case when p_params->>'status' = 'active' and s.current_period_end is null and s.trial_ends_at is not null then 'trial' else p_params->>'status' end, cancelled_at = case when p_params->>'status' = 'cancelled' then now() else cancelled_at end where id = s.id returning * into n;
  perform private.sub_notify(p_school_id, 'subscription_changed', 'warning', 'RADX changed your subscription', 'Status: '||replace(n.status,'_',' ')||'. Contact RADX if you have a question.', 'status:'||s.id||':'||extract(epoch from now())::bigint);
 elsif p_action = 'set_enforcement' then
  update public.school_subscriptions set enforcement = p_params->>'enforcement' where id = s.id returning * into n;
 elsif p_action = 'set_notes' then update public.school_subscriptions set admin_notes = left(p_params->>'notes',2000) where id = s.id returning * into n;
 elsif p_action = 'negotiated_price' then
  select * into p from public.subscription_plans where code = p_params->>'plan_code';
  if p.id is null or p.category = 'trial' then raise exception 'Choose a package'; end if;
  v_months := case p_params->>'interval' when 'monthly' then 1 when 'quarterly' then 3 when 'half_yearly' then 6 when 'yearly' then 12 else (p_params->>'months')::int end;
  update public.subscription_negotiated_prices set status = 'revoked', revoked_by = v.user_id, revoked_at = now() where school_id = p_school_id and plan_id = p.id and billing_interval = p_params->>'interval' and status = 'active';
  if p_params->>'amount_paise' is not null then
   insert into public.subscription_negotiated_prices(school_id, plan_id, billing_interval, months, amount_paise, valid_until, reason, created_by) values (p_school_id, p.id, p_params->>'interval', v_months, (p_params->>'amount_paise')::bigint, (p_params->>'valid_until')::timestamptz, v_reason, v.user_id);
   perform private.sub_notify(p_school_id, 'price_change', 'info', 'RADX has set a price for your school', 'See it in Subscription & Billing.', 'price:'||s.id||':'||extract(epoch from clock_timestamp())::bigint);
  end if;
  v_new := p_params;
 elsif p_action = 'set_feature' then
  update public.custom_school_entitlements set status = 'revoked', revoked_by = v.user_id, revoked_at = now() where school_id = p_school_id and feature_key = p_params->>'feature_key' and status = 'active';
  if p_params->>'enabled' is not null then insert into public.custom_school_entitlements(school_id, feature_key, feature_enabled, valid_until, reason, created_by) values (p_school_id, p_params->>'feature_key', (p_params->>'enabled')::boolean, (p_params->>'valid_until')::timestamptz, v_reason, v.user_id); end if;
  v_new := p_params;
 elsif p_action = 'set_limit' then
  update public.custom_school_entitlements set status = 'revoked', revoked_by = v.user_id, revoked_at = now() where school_id = p_school_id and limit_key = p_params->>'limit_key' and status = 'active';
  if p_params->>'mode' is not null then insert into public.custom_school_entitlements(school_id, limit_key, limit_mode, limit_value, is_unlimited, valid_until, reason, created_by)
   values (p_school_id, p_params->>'limit_key', p_params->>'mode', (p_params->>'value')::bigint, p_params->>'value' is null, (p_params->>'valid_until')::timestamptz, v_reason, v.user_id); end if;
  v_new := p_params;
 elsif p_action = 'give_addon' then
  select * into a from public.subscription_addons where code = p_params->>'addon_code'; select * into av from public.subscription_addon_versions where id = a.current_version_id;
  if av.id is null then raise exception 'Add-on not found'; end if;
  if exists (select 1 from public.school_subscription_addons where school_id = p_school_id and addon_id = a.id and status = 'active') then raise exception 'This add-on is already active'; end if;
  insert into public.school_subscription_addons(school_id, addon_id, addon_version_id, quantity, monthly_price_paise, billing_basis, ends_at, created_by) values (p_school_id, a.id, av.id, coalesce((p_params->>'quantity')::int,1), 0, 'complimentary', (p_params->>'ends_at')::timestamptz, v.user_id);
  perform private.sub_notify(p_school_id, 'addon_activated', 'success', 'Add-on activated by RADX', av.name, 'giveaddon:'||s.id||':'||extract(epoch from now())::bigint);
  v_new := p_params;
 elsif p_action = 'remove_addon' then
  update public.school_subscription_addons x set status = 'cancelled', ends_at = now(), updated_at = now() from public.subscription_addons y where y.id = x.addon_id and y.code = p_params->>'addon_code' and x.school_id = p_school_id and x.status = 'active';
  if not found then raise exception 'This add-on is not active'; end if; v_new := p_params;
 else raise exception 'Unknown action'; end if;
 v_new := coalesce(v_new, to_jsonb(n));
 perform private.sub_event(p_school_id, 'radx.'||p_action, 'radx', v.user_id, jsonb_build_object('params', p_params, 'reason', v_reason));
 perform private.platform_audit(v, 'subscription.school_'||p_action, 'school', p_school_id, p_school_id, to_jsonb(s), v_new, v_reason);
 return jsonb_build_object('ok', true, 'result', case when p_action = 'record_payment' then v_new end);
end; $$;
-- Preview of what a school would pay, for the "record payment" form
create or replace function public.cc_sub_quote(p_school_id text, p_plan_code text, p_interval text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin perform private.platform_require('billing.read'); return private.sub_quote(p_school_id, p_plan_code, p_interval, null, null, true); end; $$;

create or replace function public.cc_sub_billing()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require('billing.read');
 return jsonb_build_object(
  'payments', (select coalesce(jsonb_agg(to_jsonb(p) || jsonb_build_object('school_name', (select school_name from public.school_tenants t where t.school_id = p.school_id)) order by p.created_at desc), '[]') from (select * from public.platform_payments order by created_at desc limit 500) p),
  'attempts', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'school_id', a.school_id, 'school_name', (select school_name from public.school_tenants t where t.school_id = a.school_id), 'kind', a.kind, 'provider', a.provider, 'status', a.status, 'amount_paise', a.amount_paise, 'plan_code', a.quote->>'plan_code', 'interval', a.quote->>'interval', 'failure_reason', a.failure_reason, 'created_at', a.created_at, 'paid_at', a.paid_at) order by a.created_at desc), '[]') from (select * from public.subscription_payment_attempts order by created_at desc limit 300) a),
  'invoices', (select coalesce(jsonb_agg(to_jsonb(i) order by i.issued_at desc, i.invoice_no desc), '[]') from (select * from public.subscription_invoices order by issued_at desc limit 500) i),
  'refunds', (select coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object('payment_ref', (select provider_payment_id from public.platform_payments p where p.id = r.payment_id)) order by r.created_at desc), '[]') from (select * from public.subscription_refunds order by created_at desc limit 200) r),
  'negotiated', (select coalesce(jsonb_agg(to_jsonb(n) || jsonb_build_object('plan_code', p.code, 'school_name', t.school_name, 'list_paise', (select x.amount_paise from public.subscription_plan_prices x where x.version_id = p.current_version_id and x.billing_interval = n.billing_interval and x.is_enabled)) order by n.created_at desc), '[]')
     from public.subscription_negotiated_prices n join public.subscription_plans p on p.id = n.plan_id join public.school_tenants t on t.school_id = n.school_id),
  'custom', (select coalesce(jsonb_agg(to_jsonb(c) || jsonb_build_object('school_name', t.school_name) order by c.created_at desc), '[]') from public.custom_school_entitlements c join public.school_tenants t on t.school_id = c.school_id where c.status = 'active'),
  'webhooks', (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'event_type', w.event_type, 'signature_valid', w.signature_valid, 'status', w.status, 'error', w.error, 'received_at', w.received_at) order by w.id desc), '[]') from (select * from public.platform_payment_webhook_events order by id desc limit 100) w),
  'provider', (select to_jsonb(i) from public.platform_integrations i where i.provider = 'razorpay'));
end; $$;
create or replace function public.cc_sub_history(p_search text default null, p_page integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins; q text := nullif(btrim(coalesce(p_search,'')),''); v_audit boolean;
begin
 v := private.platform_require('billing.read');
 v_audit := v.role_code = 'super_owner' or exists (select 1 from public.platform_role_permissions where role_code = v.role_code and permission_code = 'audit.read');
 return jsonb_build_object(
  'events', (select coalesce(jsonb_agg(to_jsonb(e) || jsonb_build_object('school_name', (select school_name from public.school_tenants t where t.school_id = e.school_id)) order by e.id desc), '[]') from (select * from public.subscription_events where q is null or event_type ilike '%'||q||'%' or school_id ilike '%'||q||'%' order by id desc limit 100 offset greatest(coalesce(p_page,0),0)*100) e),
  'audit', case when v_audit then (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'admin_email', a.admin_email, 'action', a.action, 'target_id', a.target_id, 'school_id', a.school_id, 'reason', a.reason, 'outcome', a.outcome, 'previous_value', a.previous_value, 'new_value', a.new_value, 'created_at', a.created_at) order by a.id desc), '[]')
     from (select * from public.platform_audit_logs where (action like 'subscription.%' or action like 'billing.%') and (q is null or action ilike '%'||q||'%' or school_id ilike '%'||q||'%' or target_id ilike '%'||q||'%') order by id desc limit 100 offset greatest(coalesce(p_page,0),0)*100) a) end);
end; $$;

-- Refund, step 1: check and record the request. The Edge Function then calls the provider; the webhook completes it.
create or replace function public.cc_sub_refund_request(p_payment_id text, p_amount_paise bigint, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; p public.platform_payments; v_open bigint; v_id uuid;
begin
 v := private.platform_require('billing.manage'); v_reason := private.platform_need_reason(p_reason);
 select * into p from public.platform_payments where id = p_payment_id::uuid for update;
 if p.id is null or p.status not in ('captured','partially_refunded') then raise exception 'This payment cannot be refunded'; end if;
 select coalesce(sum(amount_paise),0) into v_open from public.subscription_refunds where payment_id = p.id and status in ('requested','pending','processed');
 if p_amount_paise is null or p_amount_paise < 100 or v_open + p_amount_paise > coalesce(p.amount_paise, round(p.amount*100)::bigint) then raise exception 'The refund is more than the amount left on this payment'; end if;
 insert into public.subscription_refunds(payment_id, school_id, amount_paise, reason, requested_by) values (p.id, p.school_id, p_amount_paise, v_reason, v.user_id) returning id into v_id;
 perform private.platform_audit(v, 'subscription.refund_requested', 'payment', p.provider_payment_id, p.school_id, null, jsonb_build_object('refund_id', v_id, 'amount_paise', p_amount_paise), v_reason);
 return jsonb_build_object('refund_id', v_id, 'provider', p.provider, 'provider_payment_id', p.provider_payment_id, 'amount_paise', p_amount_paise);
end; $$;
-- Offline refunds are completed here, after RADX has sent the money back.
create or replace function public.cc_sub_refund_offline(p_refund_id text, p_reference text, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; r public.subscription_refunds; p public.platform_payments;
begin
 v := private.platform_require('billing.manage');
 select * into r from public.subscription_refunds where id = p_refund_id::uuid; select * into p from public.platform_payments where id = r.payment_id;
 if p.provider is distinct from 'offline' then raise exception 'Only offline payments are refunded by hand'; end if;
 if length(btrim(coalesce(p_reference,''))) < 4 then raise exception 'Enter the bank reference of the refund'; end if;
 perform private.platform_audit(v, 'subscription.refund_completed', 'payment', p.provider_payment_id, p.school_id, null, jsonb_build_object('reference', p_reference), private.platform_need_reason(p_reason));
 return private.sub_refund_update(p.provider_payment_id, 'OFF-'||upper(btrim(p_reference)), r.amount_paise, 'processed');
end; $$;
create or replace function public.sub_internal_refund_failed(p_refund_id uuid)
returns void language sql security definer set search_path = '' as $$ update public.subscription_refunds set status = 'failed', updated_at = now() where id = p_refund_id and status = 'requested'; $$;

-- The old "Edit plan" action would bypass versions, so it now points to Subscription Management. Discounts are unchanged.
do $$ begin
 if to_regprocedure('private.cc_billing_action_v1(text,jsonb,text)') is null then
  alter function public.cc_billing_action(text,jsonb,text) set schema private;
  alter function private.cc_billing_action(text,jsonb,text) rename to cc_billing_action_v1;
 end if;
end $$;
create or replace function public.cc_billing_action(p_action text, p_params jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
 if p_action = 'update_plan' then perform private.platform_require('billing.manage'); raise exception 'Packages are edited in Subscription Management, where every change creates a new version.'; end if;
 return private.cc_billing_action_v1(p_action, p_params, p_reason);
end; $$;

do $$ declare f record; begin
 for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and (p.proname like 'cc\_sub\_%' or p.proname = 'cc_billing_action') loop
  execute format('revoke all on function %s from public, anon', f.sig); execute format('grant execute on function %s to authenticated', f.sig);
 end loop;
 for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and (p.proname like 'cc\_sub\_%' or p.proname = 'cc_billing_action_v1') loop
  execute format('revoke all on function %s from public, anon, authenticated', f.sig);
 end loop;
 revoke all on function public.sub_internal_refund_failed(uuid) from public, anon, authenticated;
 grant execute on function public.sub_internal_refund_failed(uuid) to service_role;
end $$;
