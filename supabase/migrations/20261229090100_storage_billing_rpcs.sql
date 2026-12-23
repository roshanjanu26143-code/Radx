-- Storage usage, pricing and billing: functions for the RADX Control Center (cc_stg_*) and for the school's own Admin.
--
-- RADX functions return counts and sizes only. No file name, folder, bucket, document type or table name of a school
-- leaves the database through them. get_school_storage_center returns the detailed breakdown to that school's Admin only.

------------------------------------------------------------------------------
-- 1. Shared pieces
------------------------------------------------------------------------------
create or replace function private.stg_can(v public.platform_admins, p_perm text)
returns boolean language sql stable security definer set search_path = '' as $$
 select v.role_code = 'super_owner' or exists (select 1 from public.platform_role_permissions where role_code = v.role_code and permission_code = p_perm);
$$;

create or replace function private.stg_bill_json(p_school text, p_limit integer default 200)
returns jsonb language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'school_id', b.school_id, 'school_name', t.school_name, 'invoice_no', b.invoice_no, 'issued_at', b.issued_at, 'period_start', b.period_start, 'period_end', b.period_end, 'due_date', b.due_date,
   'previous_balance_paise', b.previous_balance_paise, 'subtotal_paise', b.subtotal_paise, 'discount_paise', b.discount_paise, 'tax_paise', b.tax_paise, 'total_paise', b.total_paise, 'credited_paise', b.credited_paise, 'paid_paise', b.paid_paise,
   'outstanding_paise', b.outstanding_paise, 'status', b.status, 'is_overdue', b.is_overdue, 'paid_on', b.paid_on, 'reminders_sent', b.reminders_sent, 'last_reminder_at', b.last_reminder_at, 'automatic', b.created_by is null,
   'document', to_jsonb(i) - array['attempt_id','payment_id'],
   'credit_notes', (select coalesce(jsonb_agg(to_jsonb(n) - array['attempt_id','payment_id'] order by n.issued_at), '[]') from public.subscription_invoices n where n.original_invoice_id = b.invoice_id),
   'payments', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'reference', p.provider_payment_id, 'provider', p.provider, 'method', p.method, 'amount_paise', p.amount_paise, 'refunded_paise', p.refunded_paise, 'status', p.status, 'received_on', coalesce(p.received_on, private.stg_today(p.created_at))) order by p.created_at), '[]') from public.platform_payments p where p.storage_bill_id = b.id)
  ) order by b.issued_at desc, b.invoice_no desc), '[]')
 from (select * from private.stg_bill_status where p_school is null or school_id = p_school order by issued_at desc, invoice_no desc limit p_limit) b
 join public.subscription_invoices i on i.id = b.invoice_id join public.school_tenants t on t.school_id = b.school_id;
$$;

create or replace function private.stg_request_json(p_school text, p_limit integer default 100)
returns jsonb language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'token', r.request_token, 'school_id', r.school_id, 'school_name', t.school_name, 'extra_bytes', r.extra_bytes, 'quoted_paise', round(r.quoted_price_inr * 100), 'status', r.status, 'created_at', r.created_at, 'reviewed_at', r.reviewed_at, 'reviewer_note', r.reviewer_note,
   'platform_request_id', (select q.id from public.platform_requests q where q.source_table = 'school_subscription_requests' and q.source_id = r.id::text limit 1),
   'note', (select q.description from public.platform_requests q where q.source_table = 'school_subscription_requests' and q.source_id = r.id::text limit 1)) order by r.created_at desc), '[]')
 from (select * from public.school_subscription_requests where request_type = 'storage_upgrade' and (p_school is null or school_id = p_school) order by created_at desc limit p_limit) r join public.school_tenants t on t.school_id = r.school_id;
$$;

-- One card per school. Money fields only for roles that may see billing; contact details only for roles that may see accounts.
create or replace function private.stg_school_rows(p_school text, p_money boolean, p_contact boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object('school_id', t.school_id, 'school_name', t.school_name, 'account_status', t.account_status, 'registered_at', t.created_at,
   'plan_code', a.j->>'plan_code', 'plan_name', a.j->>'plan_name', 'subscription_status', a.j->>'status', 'enforcement', a.j->>'enforcement', 'unlimited', (a.j->>'unlimited')::boolean,
   'allocated_bytes', (a.j->>'allocated_bytes')::bigint, 'extra_bytes', (a.j->>'extra_bytes')::bigint, 'fixed_limit', private.stg_fixed_limit(t.school_id),
   'included_bytes', (m.j->>'included_bytes')::numeric, 'used_bytes', coalesce(u.used_bytes, 0), 'images_count', u.images_count, 'images_bytes', u.images_bytes, 'files_count', u.files_count, 'files_bytes', u.files_bytes,
   'additional_bytes', case when m.j->>'included_bytes' is null then 0 else greatest(coalesce(u.used_bytes,0) - (m.j->>'included_bytes')::numeric, 0) end,
   'percent', case when (a.j->>'allocated_bytes')::bigint > 0 then trunc(coalesce(u.used_bytes,0) * 100.0 / (a.j->>'allocated_bytes')::bigint, 1) end, 'alert_step', coalesce(s.alert_step, 0), 'limit_reached_at', s.limit_reached_at, 'last_sync_at', s.last_sync_at,
   'data_rows', d.rows, 'data_bytes_estimate', d.bytes, 'pending_request_bytes', (select r.extra_bytes from public.school_subscription_requests r where r.school_id = t.school_id and r.request_type = 'storage_upgrade' and r.status = 'pending' limit 1))
  || case when p_money then jsonb_build_object('price_paise', (m.j->>'price_paise')::int, 'month', m.j, 'charge_paise', (m.j->>'amount_paise')::bigint, 'outstanding_paise', b.outstanding, 'billing_status', b.status, 'negotiated', (private.stg_terms(t.school_id, date_trunc('month', private.stg_today())::date)->>'negotiated')::boolean) else '{}'::jsonb end
  || case when p_contact then jsonb_build_object('email', coalesce(p.email, t.admin_email), 'phone', p.phone) else '{}'::jsonb end order by t.school_name, t.school_id), '[]')
 from public.school_tenants t
 cross join lateral (select private.stg_allowance(t.school_id) as j) a
 cross join lateral (select private.stg_month(t.school_id, date_trunc('month', private.stg_today())::date, private.stg_today()) as j) m
 left join lateral (select * from public.storage_usage_daily x where x.school_id = t.school_id order by x.day desc limit 1) u on true
 left join public.storage_school_state s on s.school_id = t.school_id
 left join public.subscription_billing_profiles p on p.school_id = t.school_id
 cross join lateral (select sum(row_count)::bigint as rows, sum(estimated_bytes)::bigint as bytes from public.storage_data_usage x where x.school_id = t.school_id) d
 cross join lateral (select coalesce(sum(outstanding_paise),0)::bigint as outstanding, case when count(*) = 0 then 'none' when bool_or(is_overdue) then 'overdue' when bool_or(status = 'partially_paid') then 'partially_paid' when bool_or(status = 'pending') then 'pending' when bool_or(status = 'paid') then 'paid' else 'waived' end as status
   from private.stg_bill_status x where x.school_id = t.school_id) b
 where p_school is null or t.school_id = p_school;
$$;

-- Money by calendar month (IST). "Collected" counts recorded payments only.
create or replace function private.stg_revenue(p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object('month', m.d, 'billed_paise', (select coalesce(sum(b.total_paise),0) from private.stg_bill_status b where date_trunc('month', b.issued_at at time zone 'Asia/Kolkata')::date = m.d),
   'credited_paise', (select coalesce(sum(n.total_paise),0) from public.subscription_invoices n join public.storage_bills b on b.invoice_id = n.original_invoice_id where date_trunc('month', n.issued_at at time zone 'Asia/Kolkata')::date = m.d),
   'collected_paise', (select coalesce(sum(p.amount_paise - p.refunded_paise),0) from public.platform_payments p where p.storage_bill_id is not null and p.status in ('captured','partially_refunded','refunded') and date_trunc('month', coalesce(p.received_on, private.stg_today(p.created_at)))::date = m.d),
   'cost_paise', (select sum(c.amount_paise) from public.storage_infra_costs c where c.month = m.d)) order by m.d), '[]')
 from (select g::date as d from generate_series(date_trunc('month', p_from::timestamp), date_trunc('month', p_to::timestamp), interval '1 month') g) m;
$$;

------------------------------------------------------------------------------
-- 2. RADX Control Center: read
------------------------------------------------------------------------------
create or replace function public.cc_stg_overview(p_from text, p_to text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins; v_from date := p_from::date; v_to date := p_to::date; v_money boolean; v_rows jsonb; v_db record; r jsonb;
begin
 v := private.platform_require('storage.read');
 if v_from is null or v_to is null or v_from > v_to or v_to - v_from > 1100 then raise exception 'Choose a valid date range'; end if;
 v_money := private.stg_can(v, 'billing.read'); v_rows := private.stg_school_rows(null, v_money, false);
 select pg_catalog.pg_database_size(pg_catalog.current_database()) as size, xact_commit + xact_rollback as tx, stats_reset into v_db from pg_catalog.pg_stat_database where datname = pg_catalog.current_database();
 r := jsonb_build_object(
  'schools', v_rows,
  'totals', (select jsonb_build_object('registered', count(*), 'active', count(*) filter (where x->>'account_status' = 'active'), 'used_bytes', coalesce(sum((x->>'used_bytes')::bigint),0), 'allocated_bytes', coalesce(sum((x->>'allocated_bytes')::bigint),0),
     'images_count', coalesce(sum((x->>'images_count')::bigint),0), 'files_count', coalesce(sum((x->>'files_count')::bigint),0)) from jsonb_array_elements(v_rows) x),
  'platform_files_bytes', (select coalesce(sum(coalesce((o.metadata->>'size')::bigint,0)),0) from storage.objects o where not exists (select 1 from public.storage_file_ledger l where l.object_id = o.id)),
  'database', jsonb_build_object('size_bytes', v_db.size, 'transactions', v_db.tx, 'transactions_since', v_db.stats_reset),
  'activity', (select jsonb_build_object('uploaded_images', coalesce(sum(images) filter (where kind in ('upload','large_upload')),0), 'uploaded_files', coalesce(sum(files) filter (where kind in ('upload','large_upload')),0), 'uploaded_bytes', coalesce(sum(bytes) filter (where kind in ('upload','large_upload')),0),
     'deleted_items', coalesce(sum(images + files) filter (where kind = 'delete'),0), 'deleted_bytes', coalesce(sum(bytes) filter (where kind = 'delete'),0)) from public.storage_activity where private.stg_today(at) between v_from and v_to),
  'trend', (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'used_bytes', b) order by day), '[]') from (select day, sum(used_bytes) as b from public.storage_usage_daily where day between v_from and v_to group by day) z),
  'last_sync_at', (select max(last_sync_at) from public.storage_school_state));
 if v_money then
  r := r || jsonb_build_object('money', (select jsonb_build_object('pending_count', count(*) filter (where outstanding_paise > 0), 'pending_paise', coalesce(sum(outstanding_paise),0), 'overdue_count', count(*) filter (where is_overdue), 'overdue_paise', coalesce(sum(outstanding_paise) filter (where is_overdue),0)) from private.stg_bill_status),
   'collected_paise', (select coalesce(sum(amount_paise - refunded_paise),0) from public.platform_payments where storage_bill_id is not null and status in ('captured','partially_refunded','refunded') and coalesce(received_on, private.stg_today(created_at)) between v_from and v_to),
   'estimated_month_paise', (select coalesce(sum((x->>'charge_paise')::bigint),0) from jsonb_array_elements(v_rows) x),
   'revenue', private.stg_revenue(least(v_from, (date_trunc('month', private.stg_today()) - interval '5 months')::date), greatest(v_to, private.stg_today())),
   'billing_activity', (select coalesce(jsonb_agg(z.j order by z.at desc), '[]') from (select * from (
      select b.issued_at as at, jsonb_build_object('at', b.issued_at, 'kind', 'invoice', 'school_id', b.school_id, 'school_name', t.school_name, 'text', b.invoice_no, 'amount_paise', b.total_paise) as j from private.stg_bill_status b join public.school_tenants t on t.school_id = b.school_id
      union all select p.created_at, jsonb_build_object('at', p.created_at, 'kind', 'payment', 'school_id', p.school_id, 'school_name', t.school_name, 'text', p.provider_payment_id, 'amount_paise', p.amount_paise) from public.platform_payments p join public.school_tenants t on t.school_id = p.school_id where p.storage_bill_id is not null and p.status <> 'failed'
      union all select q.created_at, jsonb_build_object('at', q.created_at, 'kind', 'request', 'school_id', q.school_id, 'school_name', t.school_name, 'text', q.request_token, 'bytes', q.extra_bytes, 'status', q.status) from public.school_subscription_requests q join public.school_tenants t on t.school_id = q.school_id where q.request_type = 'storage_upgrade') e order by at desc limit 12) z));
 end if;
 return r;
end; $$;

create or replace function public.cc_stg_schools()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins;
begin
 v := private.platform_require('storage.read');
 return jsonb_build_object('schools', private.stg_school_rows(null, private.stg_can(v,'billing.read'), private.stg_can(v,'users.read')), 'requests', private.stg_request_json(null),
  'thresholds', (select jsonb_build_object('info', info_percent, 'high', high_percent, 'critical', critical_percent) from public.storage_settings where id));
end; $$;

create or replace function public.cc_stg_school(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_admins; r jsonb; v_money boolean;
begin
 v := private.platform_require('storage.read'); v_money := private.stg_can(v,'billing.read');
 if not exists (select 1 from public.school_tenants where school_id = p_school_id) then raise exception 'School not found'; end if;
 r := jsonb_build_object('school', private.stg_school_rows(p_school_id, v_money, private.stg_can(v,'users.read'))->0,
  'daily', (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'used_bytes', used_bytes, 'images_bytes', images_bytes, 'files_bytes', files_bytes, 'allocated_bytes', allocated_bytes) order by day), '[]') from public.storage_usage_daily where school_id = p_school_id and day > private.stg_today() - 366),
  'activity', (select coalesce(jsonb_agg(to_jsonb(a) - array['school_id'] order by a.at desc, a.id desc), '[]') from (select * from public.storage_activity where school_id = p_school_id order by at desc, id desc limit 200) a),
  'requests', private.stg_request_json(p_school_id, 50), 'data_measured_at', (select max(measured_at) from public.storage_data_usage where school_id = p_school_id),
  'settings', (select to_jsonb(s) - array['id','updated_by'] from public.storage_settings s where id));
 if v_money then r := r || jsonb_build_object('bills', private.stg_bill_json(p_school_id),
  'months', (select coalesce(jsonb_agg(m.detail || jsonb_build_object('invoice_no', b.invoice_no) order by m.month desc), '[]') from public.storage_month_charges m left join private.stg_bill_status b on b.id = m.bill_id where m.school_id = p_school_id),
  'terms', (select coalesce(jsonb_agg(to_jsonb(x) - 'created_by' order by x.id desc), '[]') from public.storage_price_rules x where x.school_id = p_school_id),
  'adjustments', (select coalesce(jsonb_agg(to_jsonb(x) - 'created_by' order by x.created_at desc), '[]') from public.storage_adjustments x where x.school_id = p_school_id),
  'unlinked_payments', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'reference', p.provider_payment_id, 'provider', p.provider, 'amount_paise', p.amount_paise, 'created_at', p.created_at) order by p.created_at desc), '[]') from public.platform_payments p where p.school_id = p_school_id and p.kind = 'storage' and p.status = 'captured' and p.storage_bill_id is null and p.attempt_id is null)); end if;
 return r;
end; $$;

create or replace function public.cc_stg_billing()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
 perform private.platform_require('billing.read');
 return jsonb_build_object('bills', private.stg_bill_json(null, 1000), 'revenue', private.stg_revenue((date_trunc('year', private.stg_today()) - interval '2 years')::date, private.stg_today()),
  'costs', (select coalesce(jsonb_agg(to_jsonb(c) - 'updated_by' order by c.month desc, c.category), '[]') from public.storage_infra_costs c),
  'rules', (select coalesce(jsonb_agg(to_jsonb(x) - 'created_by' order by x.id desc), '[]') from public.storage_price_rules x where x.school_id is null),
  'current_terms', (select to_jsonb(x) - 'created_by' from public.storage_price_rules x where x.school_id is null and x.effective_month <= private.stg_today() order by x.effective_month desc, x.id desc limit 1),
  'settings', (select to_jsonb(s) - array['id','updated_by'] from public.storage_settings s where id), 'gst_enabled', (select gst_enabled from public.subscription_settings where id),
  'plans', (select coalesce(jsonb_agg(jsonb_build_object('code', p.code, 'name', pv.name, 'storage_bytes', l.limit_value, 'unlimited', coalesce(l.is_unlimited,false)) order by p.sort_order), '[]') from public.subscription_plans p join public.subscription_plan_versions pv on pv.id = p.current_version_id left join public.subscription_plan_limits l on l.version_id = pv.id and l.limit_key = 'storage_bytes' where p.category <> 'trial'));
end; $$;

------------------------------------------------------------------------------
-- 3. RADX Control Center: changes. Every one needs a reason and is written to the audit trail.
------------------------------------------------------------------------------
create or replace function private.stg_credit(p_bill uuid, p_amount bigint, p_label text, p_reason text)
returns text language plpgsql security definer set search_path = '' as $$
declare i public.subscription_invoices; b public.storage_bills; v_tax bigint; v_c bigint; v_s bigint; n record;
begin
 select * into b from public.storage_bills where id = p_bill; select * into i from public.subscription_invoices where id = b.invoice_id;
 v_tax := case when i.total_paise = 0 then 0 else round((i.cgst_paise + i.sgst_paise + i.igst_paise)::numeric * p_amount / i.total_paise)::bigint end;
 v_c := case when i.igst_paise > 0 then 0 else v_tax / 2 end; v_s := case when i.igst_paise > 0 then 0 else v_tax - v_tax / 2 end;
 select * into n from private.sub_next_invoice_no('credit_note');
 insert into public.subscription_invoices(doc_type, invoice_no, financial_year, school_id, original_invoice_id, seller, buyer, lines, currency, subtotal_paise, taxable_paise, cgst_paise, sgst_paise, igst_paise, tax_note, total_paise, reason)
 values ('credit_note', n.no, n.fy, i.school_id, i.id, i.seller, i.buyer, jsonb_build_array(jsonb_build_object('type','storage_credit','name', p_label||' on '||i.invoice_no, 'quantity', 1, 'amount_paise', p_amount - v_tax)), i.currency,
  p_amount - v_tax, p_amount - v_tax, v_c, v_s, case when i.igst_paise > 0 then v_tax else 0 end, i.tax_note, p_amount, p_reason);
 return n.no;
end; $$;

create or replace function public.cc_stg_action(p_action text, p_params jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; v_reason text; v_school text := p_params->>'school_id'; b record; s public.storage_settings; n public.storage_settings; pay public.platform_payments; v_prev jsonb; v_new jsonb; v_amount bigint := (p_params->>'amount_paise')::bigint;
        v_month date; d jsonb; k text; x bigint; v_target text; v_id uuid; m date; v_ref text; v_on date; v_now date := date_trunc('month', private.stg_today())::date;
begin
 v := private.platform_require('billing.manage'); v_reason := private.platform_need_reason(p_reason);
 if p_params ? 'bill_id' then
  perform 1 from public.storage_bills where id = (p_params->>'bill_id')::uuid for update;
  select * into b from private.stg_bill_status where id = (p_params->>'bill_id')::uuid;
  if b.id is null then raise exception 'Invoice not found'; end if;
  v_school := b.school_id; v_target := b.invoice_no;
  v_prev := jsonb_build_object('invoice_no', b.invoice_no, 'status', b.status, 'outstanding_paise', b.outstanding_paise);
 elsif v_school is not null and not exists (select 1 from public.school_tenants where school_id = v_school) then raise exception 'School not found'; end if;

 if p_action = 'update_settings' then
  select * into s from public.storage_settings where id for update;
  for k in select jsonb_object_keys(p_params) loop if k not in ('info_percent','high_percent','critical_percent','limit_policy','grace_days','grace_extra_percent','large_upload_bytes','auto_invoices','invoice_due_days') then raise exception 'Unknown setting: %', left(k,40); end if; end loop;
  n := jsonb_populate_record(s, p_params);
  if not (n.info_percent >= 1 and n.info_percent < n.high_percent and n.high_percent < n.critical_percent and n.critical_percent < 100) then raise exception 'Alert steps must rise from information to high to critical, all below 100%%'; end if;
  update public.storage_settings set info_percent = n.info_percent, high_percent = n.high_percent, critical_percent = n.critical_percent, limit_policy = n.limit_policy, grace_days = n.grace_days, grace_extra_percent = n.grace_extra_percent,
   large_upload_bytes = n.large_upload_bytes, auto_invoices = n.auto_invoices, invoice_due_days = n.invoice_due_days, updated_by = v.user_id, updated_at = now() where id;
  v_prev := to_jsonb(s); v_new := p_params;

 elsif p_action = 'set_terms' then   -- standard terms, or one school's own terms when school_id is given
  v_month := case p_params->>'start' when 'this_month' then v_now when 'next_month' then (v_now + interval '1 month')::date end;
  if v_month is null then raise exception 'Choose when the new terms start'; end if;
  if v_school is null and (p_params->>'price_paise_per_gb' is null or p_params->>'minimum_bill_paise' is null or p_params->>'gst_rate_bp' is null or p_params->>'billing_cycle' is null) then raise exception 'Fill in all standard terms'; end if;
  if v_school is null and p_params->>'included_bytes' is not null then raise exception 'Set included storage per package here'; end if;
  if v_school is not null and coalesce(p_params->'included_by_plan','{}') <> '{}'::jsonb then raise exception 'Set one included amount for a school'; end if;
  for k, x in select key, value::bigint from jsonb_each_text(coalesce(p_params->'included_by_plan','{}')) loop
   if x < 0 or not exists (select 1 from public.subscription_plans where code = k) then raise exception 'Check the included storage for package %', left(k,30); end if; end loop;
  d := (select to_jsonb(r) from public.storage_price_rules r where r.school_id is not distinct from v_school and r.effective_month <= v_now order by r.effective_month desc, r.id desc limit 1);
  if p_params->>'start' = 'this_month' then
   -- A month that has started may only become cheaper for a school.
   if v_school is null then
    if (p_params->>'price_paise_per_gb')::int > (d->>'price_paise_per_gb')::int or (p_params->>'minimum_bill_paise')::bigint > (d->>'minimum_bill_paise')::bigint or (p_params->>'gst_rate_bp')::int > (d->>'gst_rate_bp')::int
      or exists (select 1 from jsonb_each_text(coalesce(p_params->'included_by_plan','{}')) y where d->'included_by_plan'->>y.key is null or (d->'included_by_plan'->>y.key)::bigint > y.value::bigint) then raise exception 'These terms cost schools more, so they can only start next month'; end if;
   else
    v_prev := private.stg_terms(v_school, v_now);
    if (p_params->>'price_paise_per_gb')::int > (v_prev->>'price_paise')::int or (p_params->>'minimum_bill_paise')::bigint > (v_prev->>'minimum_paise')::bigint or (p_params->>'gst_rate_bp')::int > (v_prev->>'gst_rate_bp')::int
      or (p_params->>'included_bytes' is not null and (p_params->>'included_bytes')::numeric < coalesce((v_prev->>'included_bytes')::numeric, (private.stg_allowance(v_school)->>'plan_included_bytes')::numeric, 0))
      or (d is not null and ((p_params->>'price_paise_per_gb' is null and d->>'price_paise_per_gb' is not null) or (p_params->>'included_bytes' is null and d->>'included_bytes' is not null) or (p_params->>'minimum_bill_paise' is null and d->>'minimum_bill_paise' is not null))) then
     raise exception 'These terms could cost the school more, so they can only start next month'; end if;
   end if;
  end if;
  insert into public.storage_price_rules(school_id, effective_month, price_paise_per_gb, minimum_bill_paise, gst_rate_bp, billing_cycle, included_by_plan, included_bytes, reason, created_by)
  values (v_school, v_month, (p_params->>'price_paise_per_gb')::int, (p_params->>'minimum_bill_paise')::bigint, (p_params->>'gst_rate_bp')::int, p_params->>'billing_cycle', coalesce(p_params->'included_by_plan','{}'), (p_params->>'included_bytes')::bigint, v_reason, v.user_id);
  v_prev := d; v_new := p_params || jsonb_build_object('effective_month', v_month);
  if v_school is not null then perform private.sub_notify(v_school, 'storage_price', 'info', 'Your storage terms change from '||to_char(v_month,'DD Mon YYYY'), 'See the new price and included storage in Settings, Data & Storage. Earlier invoices do not change.', 'stg_terms:'||v_school||':'||currval('public.storage_price_rules_id_seq'));
  else insert into public.billing_notifications(school_id, kind, severity, title, body, dedupe_key) select t.school_id, 'storage_price', 'info', 'Storage price from '||to_char(v_month,'DD Mon YYYY'), 'Extra storage costs Rs '||round((p_params->>'price_paise_per_gb')::numeric/100,2)||' per GB a month. Storage included in your plan is not charged. Earlier invoices do not change.', 'stg_terms:'||t.school_id||':'||currval('public.storage_price_rules_id_seq')
    from public.school_tenants t where t.storage_extra_bytes > 0 on conflict (dedupe_key) do nothing; end if;

 elsif p_action = 'add_adjustment' then
  if v_school is null then raise exception 'Choose a school'; end if;
  if v_amount < 0 and v.role_code <> 'super_owner' then raise exception 'Only a Super Owner can approve a discount'; end if;
  if v_amount is null or v_amount = 0 then raise exception 'Enter an amount'; end if;
  insert into public.storage_adjustments(school_id, description, amount_paise, reason, created_by) values (v_school, btrim(p_params->>'description'), v_amount, v_reason, v.user_id) returning to_jsonb(storage_adjustments.*) into v_new;
 elsif p_action = 'cancel_adjustment' then
  update public.storage_adjustments set status = 'cancelled' where id = (p_params->>'adjustment_id')::uuid and status = 'pending' returning school_id, to_jsonb(storage_adjustments.*) into v_school, v_new;
  if v_new is null then raise exception 'This entry is already invoiced or cancelled'; end if;

 elsif p_action = 'generate_invoice' then
  if v_school is null then raise exception 'Choose a school'; end if;
  for m in select g::date from generate_series((select billing_starts_on from public.storage_settings where id)::timestamp, (v_now - interval '1 month')::timestamp, interval '1 month') g loop perform private.stg_close_month(v_school, m); end loop;
  v_id := private.stg_issue(v_school, v.user_id);
  if v_id is null then raise exception 'There is nothing to invoice. Finished months have no extra storage, and no charge is waiting.'; end if;
  select jsonb_build_object('bill_id', id, 'invoice_no', invoice_no, 'total_paise', total_paise), invoice_no into v_new, v_target from private.stg_bill_status where id = v_id;

 elsif p_action = 'record_payment' then
  v_ref := upper(btrim(coalesce(p_params->>'reference',''))); v_on := (p_params->>'received_on')::date;
  if b.id is null then raise exception 'Choose an invoice'; end if;
  if length(v_ref) < 4 or length(v_ref) > 80 then raise exception 'Enter the bank reference (UTR), cheque number or receipt number'; end if;
  if not coalesce((p_params->>'confirmed')::boolean, false) then raise exception 'Confirm that the money has been received'; end if;
  if v_on is null or v_on > private.stg_today() or v_on < private.stg_today(b.issued_at) - 60 then raise exception 'Check the date the money was received'; end if;
  if coalesce(v_amount,0) < 1 or v_amount > b.outstanding_paise then raise exception 'The amount must be between Rs 0.01 and the Rs % still due', to_char(b.outstanding_paise/100.0,'FM9999999990.00'); end if;
  if exists (select 1 from public.platform_payments where provider = 'offline' and provider_payment_id = v_ref) then raise exception 'This reference is already recorded'; end if;
  insert into public.platform_payments(provider, provider_payment_id, school_id, amount, amount_paise, status, kind, method, recorded_by, storage_bill_id, received_on, verified_at)
  values ('offline', v_ref, v_school, v_amount/100.0, v_amount, 'captured', 'storage', coalesce(left(p_params->>'method',40),'bank transfer'), v.user_id, b.id, v_on, now());
  perform private.platform_emit('payment.succeeded', 'payment:'||v_ref||':captured', v_school, 'offline', jsonb_build_object('amount', 'INR '||to_char(v_amount/100.0,'FM9999999990.00')));
  v_new := jsonb_build_object('reference', v_ref, 'amount_paise', v_amount, 'received_on', v_on);
 elsif p_action = 'link_payment' then
  select * into pay from public.platform_payments where id = (p_params->>'payment_id')::uuid for update;
  if b.id is null or pay.id is null or pay.school_id is distinct from v_school or pay.kind <> 'storage' or pay.status <> 'captured' or pay.storage_bill_id is not null or pay.attempt_id is not null then raise exception 'This payment cannot be used for this invoice'; end if;
  v_amount := coalesce(pay.amount_paise, round(pay.amount * 100)::bigint);
  if v_amount > b.outstanding_paise then raise exception 'The payment is more than the amount still due'; end if;
  update public.platform_payments set storage_bill_id = b.id, amount_paise = v_amount, updated_at = now() where id = pay.id;
  v_new := jsonb_build_object('reference', pay.provider_payment_id, 'amount_paise', v_amount);

 elsif p_action in ('credit_note','discount','waive') then
  if v.role_code <> 'super_owner' then raise exception 'Only a Super Owner can approve a discount, credit note or waiver'; end if;
  if b.id is null then raise exception 'Choose an invoice'; end if;
  if p_action = 'waive' then v_amount := b.outstanding_paise; end if;
  if coalesce(v_amount,0) < 1 or v_amount > b.outstanding_paise then raise exception 'The amount must be between Rs 0.01 and the Rs % still due', to_char(b.outstanding_paise/100.0,'FM9999999990.00'); end if;
  v_new := jsonb_build_object('credit_note', private.stg_credit(b.id, v_amount, case p_action when 'waive' then 'Amount waived' when 'discount' then 'Approved discount' else 'Credit' end, v_reason), 'amount_paise', v_amount);
  if p_action = 'waive' then update public.storage_bills set waived_at = now(), waived_by = v.user_id where id = b.id; end if;
  perform private.sub_notify(v_school, 'storage_credit', 'success', 'Rs '||to_char(v_amount/100.0,'FM99,99,99,990.00')||' taken off invoice '||b.invoice_no, 'Credit note '||(v_new->>'credit_note')||' is in your invoice list.', 'stg_credit:'||(v_new->>'credit_note'));

 elsif p_action = 'remind' then
  if b.id is null or b.outstanding_paise <= 0 then raise exception 'Nothing is due on this invoice'; end if;
  if b.last_reminder_at > now() - interval '20 hours' then raise exception 'A reminder was already sent today'; end if;
  update public.storage_bills set reminders_sent = reminders_sent + 1, last_reminder_at = now() where id = b.id;
  perform private.sub_notify(v_school, 'storage_reminder', 'warning', 'Payment reminder: invoice '||b.invoice_no, 'Rs '||to_char(b.outstanding_paise/100.0,'FM99,99,99,990.00')||case when b.is_overdue then ' was due on ' else ' is due on ' end||to_char(b.due_date,'DD Mon YYYY')||'.', 'stg_remind:'||b.id||':'||(b.reminders_sent + 1));
  v_new := jsonb_build_object('reminders_sent', b.reminders_sent + 1);

 elsif p_action = 'set_cost' then
  v_month := date_trunc('month', (p_params->>'month')::date)::date; v_target := to_char(v_month,'YYYY-MM')||' '||(p_params->>'category');
  if v_month is null or v_month > v_now then raise exception 'Choose this month or an earlier one'; end if;
  if coalesce(v_amount,-1) < 0 then raise exception 'Enter the cost'; end if;
  select to_jsonb(c) into v_prev from public.storage_infra_costs c where month = v_month and category = p_params->>'category';
  insert into public.storage_infra_costs(month, category, amount_paise, note, updated_by) values (v_month, p_params->>'category', v_amount, left(coalesce(p_params->>'note',''),300), v.user_id)
  on conflict (month, category) do update set amount_paise = excluded.amount_paise, note = excluded.note, updated_by = excluded.updated_by, updated_at = now() returning to_jsonb(storage_infra_costs.*) into v_new;
 else raise exception 'Unknown action'; end if;

 perform private.platform_audit(v, 'billing.storage_'||p_action, 'storage_billing', coalesce(v_target, v_school, 'standard'), v_school, v_prev, v_new, v_reason);
 return jsonb_build_object('ok', true, 'result', v_new);
end; $$;

------------------------------------------------------------------------------
-- 4. The school's own Admin
------------------------------------------------------------------------------
create or replace function private.stg_breakdown(p_school text)
returns jsonb language sql stable security definer set search_path = '' as $$
 with typed as (
  select case
    when o.bucket_id = 'school-person-photos' then case when p.record_type = 'Student' then 'student_photos' when p.record_type is null then 'other' else 'staff_documents' end
    when o.bucket_id in ('school-person-documents','school-admission-documents') then case p.record_type when 'Student' then 'student_documents' when 'Teacher' then 'teacher_documents' when 'Staff' then 'staff_documents' when 'Driver & Cleaner' then 'staff_documents' else 'other' end
    when o.bucket_id in ('school-branding','school-announcements') then 'logos_media'
    when o.bucket_id like '%attendance%' then 'attendance_files' when o.bucket_id like '%exam%' then 'exam_documents' else 'other' end as k, coalesce((o.metadata->>'size')::bigint,0) as size
  from storage.objects o left join lateral (select x.record_type from public.school_people x where x.school_id = p_school and x.person_id = split_part(o.name,'/',2) limit 1) p on o.bucket_id in ('school-person-photos','school-person-documents','school-admission-documents')
  where split_part(o.name,'/',1) = p_school)
 select jsonb_agg(jsonb_build_object('key', c.k, 'label', c.l, 'source', c.src,
   'bytes', case c.src when 'measured' then (select coalesce(sum(t.size),0) from typed t where t.k = c.k) when 'estimated' then (select sum(d.estimated_bytes) from public.storage_data_usage d where d.school_id = p_school) end,
   'count', case c.src when 'measured' then (select count(*) from typed t where t.k = c.k) end) order by c.n)
 from (values (1,'student_documents','Student documents','measured'),(2,'student_photos','Student photos','measured'),(3,'teacher_documents','Teacher documents','measured'),(4,'staff_documents','Staff documents','measured'),(5,'attendance_files','Attendance attachments','measured'),
  (6,'exam_documents','Examination documents','measured'),(7,'logos_media','School logos and media','measured'),(8,'other','Other files','measured'),(9,'database','Database records','estimated'),(10,'backups','Backups','unavailable')) c(n,k,l,src);
$$;

create or replace function public.get_school_storage_center(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
 if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can view storage' using errcode = '42501'; end if;
 return jsonb_build_object('school', (private.stg_school_rows(p_school_id, true, false)->0) - array['enforcement','fixed_limit','negotiated'],
  'blocks_uploads', private.stg_allowance(p_school_id)->>'enforcement' = 'enforce',
  'breakdown', private.stg_breakdown(p_school_id),
  'data', (select coalesce(jsonb_agg(jsonb_build_object('name', initcap(replace(regexp_replace(table_name,'^school_',''),'_',' ')), 'rows', row_count, 'bytes_estimate', estimated_bytes) order by row_count desc, table_name), '[]') from public.storage_data_usage where school_id = p_school_id),
  'data_measured_at', (select max(measured_at) from public.storage_data_usage where school_id = p_school_id),
  'daily', (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'used_bytes', used_bytes, 'allocated_bytes', allocated_bytes) order by day), '[]') from public.storage_usage_daily where school_id = p_school_id and day > private.stg_today() - 366),
  'activity', (select coalesce(jsonb_agg(to_jsonb(a) - array['school_id'] order by a.at desc, a.id desc), '[]') from (select * from public.storage_activity where school_id = p_school_id order by at desc, id desc limit 50) a),
  'bills', private.stg_bill_json(p_school_id), 'requests', private.stg_request_json(p_school_id, 20),
  'alerts', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'severity', x.severity, 'title', x.title, 'body', x.body, 'created_at', x.created_at, 'read', x.read_at is not null) order by x.id desc), '[]') from (select * from public.billing_notifications where school_id = p_school_id and kind like 'storage\_%' order by id desc limit 15) x),
  'policy', (select jsonb_build_object('info', info_percent, 'high', high_percent, 'critical', critical_percent, 'limit_policy', limit_policy, 'grace_days', grace_days) from public.storage_settings where id));
end; $$;

-- Asks RADX for more storage. The price is worked out here from the current terms; nothing changes until RADX approves.
create or replace function public.request_additional_storage(p_school_id text, p_gb integer, p_note text default null, p_confirmed boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.school_subscription_requests; t jsonb;
begin
 if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can request storage' using errcode = '42501'; end if;
 if not coalesce(p_confirmed, false) then raise exception 'Confirm the request before sending it'; end if;
 if p_gb is null or p_gb < 1 or p_gb > 5000 then raise exception 'Ask for 1 to 5,000 GB'; end if;
 if length(coalesce(p_note,'')) > 500 then raise exception 'Keep the note under 500 characters'; end if;
 perform 1 from public.school_tenants where school_id = p_school_id for update;
 if exists (select 1 from public.school_subscription_requests where school_id = p_school_id and request_type = 'storage_upgrade' and status = 'pending') then raise exception 'You already have a storage request waiting for RADX'; end if;
 t := private.stg_terms(p_school_id, date_trunc('month', private.stg_today())::date);
 insert into public.school_subscription_requests(school_id, request_token, request_type, extra_bytes, quoted_price_inr, billing_period, confirmed_by)
 values (p_school_id, private.new_request_token('STU'), 'storage_upgrade', p_gb::bigint * 1073741824, round(p_gb * (t->>'price_paise')::numeric / 100, 2), 'monthly', (select auth.uid())) returning * into r;
 update public.platform_requests set title = 'Storage request: +'||p_gb||' GB', description = coalesce(btrim(p_note),'') where source_table = 'school_subscription_requests' and source_id = r.id::text;
 perform private.write_audit(p_school_id, 'storage.upgrade_requested', 'Data & Storage', 'storage_request', r.id::text, jsonb_build_object('gb', p_gb, 'quoted_price_inr', r.quoted_price_inr), 'pending', r.request_token);
 return jsonb_build_object('token', r.request_token, 'quoted_paise', round(r.quoted_price_inr * 100));
end; $$;

do $$ declare f record; begin
 for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname like 'stg\_%' loop execute format('revoke all on function %s from public, anon, authenticated', f.sig); end loop;
 for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and (p.proname like 'cc\_stg\_%' or p.proname in ('get_school_storage_center','request_additional_storage')) loop
  execute format('revoke all on function %s from public, anon', f.sig); execute format('grant execute on function %s to authenticated', f.sig);
 end loop;
end $$;
