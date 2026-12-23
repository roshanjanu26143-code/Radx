-- Storage usage, pricing and billing: tables, metering, alerts and invoices.
--
-- Builds on what exists: plans and allowances (private.sub_entitlements), invoice numbers and documents
-- (subscription_invoices), payments (platform_payments), storage requests (school_subscription_requests) and
-- notifications. Nothing here deletes a school's files, and nothing here takes money: an invoice is a request to pay.
--
-- Data rule: RADX sees counts and sizes only. Tables read by RADX functions hold no file names, folders, buckets,
-- document types or table names. The breakdown by kind of file is calculated live, only for the school's own Admin.

------------------------------------------------------------------------------
-- 1. Settings and prices
------------------------------------------------------------------------------
create table if not exists public.storage_settings (
  id boolean primary key default true check (id),
  info_percent integer not null default 70,
  high_percent integer not null default 85,
  critical_percent integer not null default 95,
  limit_policy text not null default 'block_after_grace' check (limit_policy in ('block_after_grace','never_block')),
  grace_days integer not null default 7 check (grace_days between 0 and 90),
  grace_extra_percent integer not null default 10 check (grace_extra_percent between 0 and 100),
  large_upload_bytes bigint not null default 5242880 check (large_upload_bytes >= 1048576),
  auto_invoices boolean not null default true,
  invoice_due_days integer not null default 15 check (invoice_due_days between 1 and 90),
  billing_starts_on date not null default (date_trunc('month', now() at time zone 'Asia/Kolkata') + interval '1 month')::date check (extract(day from billing_starts_on) = 1),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  check (info_percent between 1 and 99 and info_percent < high_percent and high_percent < critical_percent and critical_percent < 100)
);
insert into public.storage_settings(id) values (true) on conflict do nothing;

-- Prices are never edited. A change is a new row that starts in a later month, so an old month always keeps its price.
-- school_id null = the standard terms. For one school, an empty value means "use the standard terms".
create table if not exists public.storage_price_rules (
  id bigserial primary key,
  school_id text references public.school_tenants(school_id) on update cascade on delete cascade,
  effective_month date not null check (extract(day from effective_month) = 1),
  price_paise_per_gb integer check (price_paise_per_gb between 0 and 1000000),
  minimum_bill_paise bigint check (minimum_bill_paise between 0 and 100000000),
  gst_rate_bp integer check (gst_rate_bp between 0 and 10000),
  billing_cycle text check (billing_cycle in ('monthly','quarterly')),
  included_by_plan jsonb not null default '{}' check (jsonb_typeof(included_by_plan) = 'object'),
  included_bytes bigint check (included_bytes >= 0),
  reason text not null default '',
  created_by uuid,
  created_at timestamptz not null default now(),
  check (school_id is not null or (price_paise_per_gb is not null and minimum_bill_paise is not null and gst_rate_bp is not null and billing_cycle is not null and included_bytes is null))
);
create index if not exists storage_price_rules_lookup_idx on public.storage_price_rules(school_id, effective_month desc, id desc);
insert into public.storage_price_rules(school_id, effective_month, price_paise_per_gb, minimum_bill_paise, gst_rate_bp, billing_cycle, reason)
select null, date '2020-01-01', 600, 0, 1800, 'monthly', 'Starting price' where not exists (select 1 from public.storage_price_rules where school_id is null);

------------------------------------------------------------------------------
-- 2. Metering
------------------------------------------------------------------------------
-- One row per stored file: its size and whether it is an image. No name, folder or document type.
create table if not exists public.storage_file_ledger (
  object_id uuid primary key,
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  is_image boolean not null,
  bytes bigint not null,
  stored_at timestamptz not null
);
create index if not exists storage_file_ledger_school_idx on public.storage_file_ledger(school_id);

create table if not exists public.storage_activity (
  id bigserial primary key,
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  at timestamptz not null default now(),
  kind text not null check (kind in ('upload','large_upload','delete','size_change','limit_change')),
  images integer not null default 0,
  files integer not null default 0,
  bytes bigint not null default 0,
  old_bytes bigint,
  new_bytes bigint
);
create index if not exists storage_activity_school_idx on public.storage_activity(school_id, at desc);
create index if not exists storage_activity_at_idx on public.storage_activity(at desc);

create table if not exists public.storage_usage_daily (
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  day date not null,
  used_bytes bigint not null,
  images_count integer,
  images_bytes bigint,
  files_count integer,
  files_bytes bigint,
  allocated_bytes bigint,       -- null = unlimited or not set
  plan_included_bytes bigint,   -- allowance that comes with the plan, add-ons and RADX exceptions
  extra_bytes bigint not null default 0,  -- extra storage approved by RADX
  measured_at timestamptz not null default now(),
  primary key (school_id, day)
);
create index if not exists storage_usage_daily_day_idx on public.storage_usage_daily(day);
-- History that was already measured before this module (total size only).
insert into public.storage_usage_daily(school_id, day, used_bytes, measured_at)
select u.school_id, u.day, u.value::bigint, u.updated_at from public.platform_usage_daily u join public.school_tenants t on t.school_id = u.school_id where u.metric = 'storage_bytes'
on conflict do nothing;

-- Database use per school. Row counts are exact; the size is a share of each table by row count, so it is an estimate.
-- table_name is only ever returned to the school's own Admin.
create table if not exists public.storage_data_usage (
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  table_name text not null,
  row_count bigint not null,
  estimated_bytes bigint not null,
  measured_at timestamptz not null default now(),
  primary key (school_id, table_name)
);

create table if not exists public.storage_school_state (
  school_id text primary key references public.school_tenants(school_id) on update cascade on delete cascade,
  alert_step integer not null default 0 check (alert_step between 0 and 4),
  limit_reached_at timestamptz,
  last_sync_at timestamptz
);

------------------------------------------------------------------------------
-- 3. Bills
------------------------------------------------------------------------------
create table if not exists public.storage_bills (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null unique references public.subscription_invoices(id),
  school_id text not null references public.school_tenants(school_id) on update cascade on delete restrict,
  period_start date not null,
  period_end date not null,
  previous_balance_paise bigint not null default 0,
  due_date date not null,
  waived_at timestamptz,
  waived_by uuid,
  reminders_sent integer not null default 0,
  last_reminder_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  check (period_end >= period_start)
);
create index if not exists storage_bills_school_idx on public.storage_bills(school_id, created_at desc);

-- A finished month. Written once: usage, price and amount are kept exactly as they were on the day it closed.
create table if not exists public.storage_month_charges (
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  month date not null check (extract(day from month) = 1),
  detail jsonb not null,
  amount_paise bigint not null check (amount_paise >= 0),
  bill_id uuid references public.storage_bills(id),
  closed_at timestamptz not null default now(),
  primary key (school_id, month)
);

-- Extra infrastructure charges (+) and approved discounts (-) that go on the next invoice.
create table if not exists public.storage_adjustments (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  description text not null check (length(btrim(description)) between 3 and 120),
  amount_paise bigint not null check (amount_paise <> 0 and abs(amount_paise) <= 100000000),
  status text not null default 'pending' check (status in ('pending','billed','cancelled')),
  bill_id uuid references public.storage_bills(id),
  reason text not null,
  created_by uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists storage_adjustments_school_idx on public.storage_adjustments(school_id, status);

-- What the hosting really costs RADX. Entered by RADX from the provider's bill; never mixed with selling prices.
create table if not exists public.storage_infra_costs (
  month date not null check (extract(day from month) = 1),
  category text not null check (category in ('storage','database','bandwidth','hosting','backup','other')),
  amount_paise bigint not null check (amount_paise >= 0),
  note text not null default '',
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (month, category)
);

alter table public.platform_payments
  add column if not exists storage_bill_id uuid references public.storage_bills(id),
  add column if not exists received_on date;
create index if not exists platform_payments_storage_bill_idx on public.platform_payments(storage_bill_id) where storage_bill_id is not null;

create or replace function private.stg_guard_month()
returns trigger language plpgsql set search_path = '' as $$
begin
 if tg_op = 'UPDATE' and old.bill_id is null and (to_jsonb(new) - 'bill_id') = (to_jsonb(old) - 'bill_id') then return new; end if;
 if tg_op = 'UPDATE' and new.school_id <> old.school_id and (to_jsonb(new) - 'school_id') = (to_jsonb(old) - 'school_id') then return new; end if;
 raise exception 'A closed storage month is a permanent record and cannot be changed' using errcode = '23514';
end; $$;
create or replace trigger stg_guard_month before update on public.storage_month_charges for each row execute function private.stg_guard_month();
create or replace function private.stg_guard_rule()
returns trigger language plpgsql set search_path = '' as $$
begin
 if new.school_id is distinct from old.school_id and (to_jsonb(new) - 'school_id') = (to_jsonb(old) - 'school_id') then return new; end if;
 raise exception 'Storage prices are never edited. Add new terms instead.' using errcode = '23514';
end; $$;
create or replace trigger stg_guard_rule before update on public.storage_price_rules for each row execute function private.stg_guard_rule();

do $$ declare t text; begin
 foreach t in array array['storage_settings','storage_price_rules','storage_file_ledger','storage_activity','storage_usage_daily','storage_data_usage','storage_school_state','storage_bills','storage_month_charges','storage_adjustments','storage_infra_costs'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on public.%I from public, anon, authenticated', t);
 end loop;
end $$;

------------------------------------------------------------------------------
-- 4. Allowance, price terms and the calculation of one month
------------------------------------------------------------------------------
create or replace function private.stg_today(p_at timestamptz default now())
returns date language sql stable set search_path = '' as $$ select (p_at at time zone 'Asia/Kolkata')::date $$;

-- A limit fixed by RADX for the school replaces plan + extra, so extra storage would have no effect on it.
create or replace function private.stg_fixed_limit(p_school text)
returns boolean language sql stable security definer set search_path = '' as $$
 select exists (select 1 from public.custom_school_entitlements where school_id = p_school and status = 'active' and limit_key = 'storage_bytes' and limit_mode = 'set' and (valid_until is null or valid_until > now()))
     or exists (select 1 from public.platform_school_limits where school_id = p_school and storage_limit_bytes is not null);
$$;
create or replace function private.stg_allowance(p_school text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare e jsonb := private.sub_entitlements(p_school); v_total bigint; v_extra bigint;
begin
 v_total := (e->'limits'->'storage_bytes'->>'value')::bigint;
 select case when v_total is null or private.stg_fixed_limit(p_school) then 0 else storage_extra_bytes end into v_extra from public.school_tenants where school_id = p_school;
 return jsonb_build_object('allocated_bytes', v_total, 'extra_bytes', coalesce(v_extra,0), 'plan_included_bytes', case when v_total is not null then greatest(v_total - coalesce(v_extra,0), 0) end,
  'unlimited', coalesce((e->'limits'->'storage_bytes'->>'unlimited')::boolean, false), 'enforcement', e->>'enforcement', 'plan_code', e->>'plan_code', 'plan_name', e->>'plan_name', 'status', e->>'status', 'can_write', e->'can_write');
end; $$;

-- The terms in force for a school in a month: its own terms first, then the standard terms.
create or replace function private.stg_terms(p_school text, p_month date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare d public.storage_price_rules; s public.storage_price_rules; v_plan text;
begin
 select * into d from public.storage_price_rules where school_id is null and effective_month <= p_month order by effective_month desc, id desc limit 1;
 select * into s from public.storage_price_rules where school_id = p_school and effective_month <= p_month order by effective_month desc, id desc limit 1;
 select p.code into v_plan from public.school_subscriptions x join public.subscription_plans p on p.id = x.plan_id where x.school_id = p_school;
 return jsonb_build_object('price_paise', coalesce(s.price_paise_per_gb, d.price_paise_per_gb), 'minimum_paise', coalesce(s.minimum_bill_paise, d.minimum_bill_paise),
  'gst_rate_bp', coalesce(s.gst_rate_bp, d.gst_rate_bp), 'cycle', coalesce(s.billing_cycle, d.billing_cycle),
  'included_bytes', coalesce(s.included_bytes, (d.included_by_plan->>v_plan)::bigint),
  'negotiated', coalesce(s.price_paise_per_gb is not null or s.minimum_bill_paise is not null or s.included_bytes is not null, false));
end; $$;

-- Average daily use in a month, what is included, and what the rest costs.
-- * A day without a measurement keeps the last measured value. Days before the school existed count as zero.
-- * Use above the storage limit is not billed: the school never agreed to it.
create or replace function private.stg_month(p_school text, p_month date, p_upto date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_end date := (p_month + interval '1 month' - interval '1 day')::date; t jsonb := private.stg_terms(p_school, p_month);
        v_days int; v_missing int; v_avg numeric; v_billed numeric; v_plan numeric; v_inc numeric; v_add numeric; v_gb numeric; v_amount bigint; v_min boolean := false;
begin
 v_end := least(v_end, coalesce(p_upto, v_end));
 select count(*), count(*) filter (where x.day is not null and x.day <> d.day), avg(coalesce(x.used_bytes,0)),
        avg(least(coalesce(x.used_bytes,0), coalesce(x.allocated_bytes, x.used_bytes, 0))), avg(x.plan_included_bytes)
  into v_days, v_missing, v_avg, v_billed, v_plan
 from (select g::date as day from generate_series(p_month::timestamp, v_end::timestamp, interval '1 day') g) d
 left join lateral (select u.* from public.storage_usage_daily u where u.school_id = p_school and u.day <= d.day order by u.day desc limit 1) x on true;
 v_inc := coalesce((t->>'included_bytes')::numeric, v_plan);
 v_add := case when v_inc is null then 0 else greatest(v_billed - v_inc, 0) end;
 v_gb := round(v_add / 1073741824.0, 2);
 v_amount := round(v_gb * (t->>'price_paise')::int);
 if v_amount > 0 and v_amount < (t->>'minimum_paise')::bigint then v_amount := (t->>'minimum_paise')::bigint; v_min := true; end if;
 return jsonb_build_object('month', p_month, 'through', v_end, 'days', v_days, 'days_not_measured', v_missing, 'average_bytes', round(coalesce(v_avg,0)), 'included_bytes', round(v_inc),
  'not_billed_over_limit_bytes', round(coalesce(v_avg - v_billed,0)), 'additional_gb', v_gb, 'price_paise', (t->>'price_paise')::int, 'minimum_applied', v_min, 'gst_rate_bp', (t->>'gst_rate_bp')::int, 'cycle', t->>'cycle', 'amount_paise', v_amount);
end; $$;

------------------------------------------------------------------------------
-- 5. Bill balances. A bill is paid only through payment records; there is no "paid" switch.
------------------------------------------------------------------------------
create or replace view private.stg_bill_status as
 select b.*, i.invoice_no, i.issued_at, i.subtotal_paise, i.discount_paise, i.taxable_paise, i.cgst_paise + i.sgst_paise + i.igst_paise as tax_paise, i.total_paise,
  c.credited_paise, p.paid_paise, p.paid_on, greatest(i.total_paise - c.credited_paise - p.paid_paise, 0) as outstanding_paise,
  case when b.waived_at is not null and p.paid_paise = 0 then 'waived' when i.total_paise - c.credited_paise - p.paid_paise <= 0 then case when p.paid_paise > 0 then 'paid' else 'waived' end
       when p.paid_paise > 0 then 'partially_paid' when b.due_date < private.stg_today() then 'overdue' else 'pending' end as status,
  i.total_paise - c.credited_paise - p.paid_paise > 0 and b.due_date < private.stg_today() as is_overdue
 from public.storage_bills b join public.subscription_invoices i on i.id = b.invoice_id
 cross join lateral (select coalesce(sum(n.total_paise),0)::bigint as credited_paise from public.subscription_invoices n where n.original_invoice_id = i.id and n.doc_type = 'credit_note') c
 cross join lateral (select coalesce(sum(y.amount_paise - y.refunded_paise),0)::bigint as paid_paise, max(coalesce(y.received_on, private.stg_today(y.created_at))) as paid_on
   from public.platform_payments y where y.storage_bill_id = b.id and y.status in ('captured','partially_refunded','refunded')) p;
revoke all on private.stg_bill_status from public, anon, authenticated;

------------------------------------------------------------------------------
-- 6. Invoices
------------------------------------------------------------------------------
create or replace function private.stg_close_month(p_school text, p_month date)
returns void language plpgsql security definer set search_path = '' as $$
declare d jsonb;
begin
 if p_month >= date_trunc('month', private.stg_today())::date then raise exception 'This month is not finished yet'; end if;
 if exists (select 1 from public.storage_month_charges where school_id = p_school and month = p_month) then return; end if;
 d := private.stg_month(p_school, p_month);
 insert into public.storage_month_charges(school_id, month, detail, amount_paise) values (p_school, p_month, d, (d->>'amount_paise')::bigint) on conflict do nothing;
end; $$;

create or replace function private.stg_party(p_school text)
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object(
  'seller', jsonb_build_object('name', c.seller_legal_name, 'gstin', case when c.gst_enabled then c.seller_gstin end, 'address', c.seller_address, 'state', c.seller_state, 'sac', c.sac_code, 'footer', c.invoice_footer),
  'buyer', jsonb_build_object('name', coalesce(b.legal_name, t.school_name), 'gstin', b.gstin, 'address', coalesce(b.address, concat_ws(', ', t.address_line_1, t.address_line_2, t.city_town, t.pincode)), 'state', coalesce(b.state, t.state), 'school_id', t.school_id))
 from public.subscription_settings c, public.school_tenants t left join public.subscription_billing_profiles b on b.school_id = t.school_id where c.id and t.school_id = p_school;
$$;
create or replace function private.stg_tax_note(x jsonb)
returns text language sql immutable set search_path = '' as $$
 select case when (x->>'rate_bp')::int > 0 then (x->>'note')||' at '||trim(trailing '.' from trim(trailing '0' from ((x->>'rate_bp')::int/100.0)::numeric(6,2)::text))||'%' else x->>'note' end;
$$;

-- One invoice for every closed month that is not invoiced yet, plus pending charges and discounts. Null when there is nothing to bill.
create or replace function private.stg_issue(p_school text, p_actor uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare cfg public.storage_settings; r record; v_lines jsonb := '[]'; v_ids uuid[] := '{}'; v_sub bigint := 0; v_disc bigint := 0; v_rate int; x jsonb; p jsonb; n record; v_inv uuid; v_bill uuid; v_start date; v_end date; v_prev bigint; v_today date := private.stg_today(); v_due date;
begin
 perform pg_advisory_xact_lock(hashtext('stg_issue:'||p_school));
 select * into cfg from public.storage_settings where id;
 v_due := v_today + cfg.invoice_due_days;
 for r in select * from public.storage_month_charges where school_id = p_school and bill_id is null and amount_paise > 0 order by month loop
  v_lines := v_lines || jsonb_build_array(jsonb_build_object('type','storage','month', r.month, 'name', 'Additional storage, '||to_char(r.month,'FMMonth YYYY'),
    'quantity', case when (r.detail->>'minimum_applied')::boolean then '1' else (r.detail->>'additional_gb')||' GB' end,
    'note', 'Average use '||round((r.detail->>'average_bytes')::numeric/1073741824,2)||' GB, included '||round((r.detail->>'included_bytes')::numeric/1073741824,2)||' GB'
      ||case when (r.detail->>'minimum_applied')::boolean then ', minimum bill' else ', Rs '||round((r.detail->>'price_paise')::numeric/100,2)||' per GB' end,
    'average_bytes', r.detail->'average_bytes', 'included_bytes', r.detail->'included_bytes', 'additional_gb', r.detail->'additional_gb', 'rate_paise', r.detail->'price_paise', 'amount_paise', r.amount_paise, 'due_date', v_due));
  v_sub := v_sub + r.amount_paise; v_rate := (r.detail->>'gst_rate_bp')::int; v_start := coalesce(v_start, r.month); v_end := (r.month + interval '1 month' - interval '1 day')::date;
 end loop;
 for r in select * from public.storage_adjustments where school_id = p_school and status = 'pending' and amount_paise > 0 order by created_at loop
  v_lines := v_lines || jsonb_build_array(jsonb_build_object('type','storage_charge','name', r.description, 'quantity', 1, 'amount_paise', r.amount_paise, 'due_date', v_due)); v_sub := v_sub + r.amount_paise; v_ids := v_ids || r.id;
 end loop;
 if v_sub = 0 then return null; end if;
 for r in select * from public.storage_adjustments where school_id = p_school and status = 'pending' and amount_paise < 0 order by created_at loop
  continue when v_disc - r.amount_paise > v_sub;   -- a discount larger than the bill waits for a later invoice
  v_disc := v_disc - r.amount_paise; v_ids := v_ids || r.id;
 end loop;
 v_rate := coalesce(v_rate, (private.stg_terms(p_school, date_trunc('month', v_today)::date)->>'gst_rate_bp')::int);
 x := private.sub_tax(p_school, v_sub - v_disc, v_rate); p := private.stg_party(p_school);
 select coalesce(sum(outstanding_paise),0) into v_prev from private.stg_bill_status where school_id = p_school;
 select * into n from private.sub_next_invoice_no('invoice');
 insert into public.subscription_invoices(doc_type, invoice_no, financial_year, school_id, seller, buyer, lines, subtotal_paise, discount_paise, taxable_paise, cgst_paise, sgst_paise, igst_paise, tax_note, total_paise, period_start, period_end)
 values ('invoice', n.no, n.fy, p_school, p->'seller', p->'buyer', v_lines, v_sub, v_disc, v_sub - v_disc, (x->>'cgst_paise')::bigint, (x->>'sgst_paise')::bigint, (x->>'igst_paise')::bigint, private.stg_tax_note(x), v_sub - v_disc + (x->>'tax_paise')::bigint,
  coalesce(v_start, v_today)::timestamp at time zone 'Asia/Kolkata', coalesce(v_end, v_today)::timestamp at time zone 'Asia/Kolkata') returning id into v_inv;
 insert into public.storage_bills(invoice_id, school_id, period_start, period_end, previous_balance_paise, due_date, created_by) values (v_inv, p_school, coalesce(v_start, v_today), coalesce(v_end, v_today), v_prev, v_due, p_actor) returning id into v_bill;
 update public.storage_month_charges set bill_id = v_bill where school_id = p_school and bill_id is null and amount_paise > 0;
 update public.storage_adjustments set status = 'billed', bill_id = v_bill where id = any(v_ids);
 perform private.sub_event(p_school, 'storage.invoice_issued', case when p_actor is null then 'system' else 'radx' end, p_actor, jsonb_build_object('invoice_no', n.no, 'total_paise', v_sub - v_disc + (x->>'tax_paise')::bigint), 'stg_invoice:'||v_bill);
 perform private.sub_notify(p_school, 'storage_invoice', 'info', 'Storage invoice '||n.no, 'Rs '||to_char((v_sub - v_disc + (x->>'tax_paise')::bigint)/100.0,'FM99,99,99,990.00')||' is due on '||to_char(v_due,'DD Mon YYYY')||'. Nothing is charged automatically.', 'stg_invoice:'||v_bill);
 return v_bill;
end; $$;

create or replace function private.stg_run_billing()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare cfg public.storage_settings; r record; m date; v_now date := date_trunc('month', private.stg_today())::date; v_last date := (date_trunc('month', private.stg_today()) - interval '1 month')::date; v_n int := 0; v_err int := 0;
begin
 select * into cfg from public.storage_settings where id;
 for r in select school_id from public.school_tenants loop
  begin
   for m in select g::date from generate_series(cfg.billing_starts_on::timestamp, v_last::timestamp, interval '1 month') g loop perform private.stg_close_month(r.school_id, m); end loop;
   if cfg.auto_invoices and exists (select 1 from public.storage_month_charges where school_id = r.school_id and bill_id is null and amount_paise > 0)
     and (private.stg_terms(r.school_id, v_last)->>'cycle' = 'monthly' or extract(month from v_last)::int % 3 = 0) then
    if private.stg_issue(r.school_id, null) is not null then v_n := v_n + 1; end if;
   end if;
  exception when others then v_err := v_err + 1; raise warning 'storage billing failed for %: %', r.school_id, sqlerrm; end;
 end loop;
 for r in select b.*, t.school_name from private.stg_bill_status b join public.school_tenants t on t.school_id = b.school_id where b.outstanding_paise > 0 and b.due_date <= private.stg_today() + 3 loop
  if r.is_overdue then
   perform private.sub_notify(r.school_id, 'storage_invoice_overdue', 'warning', 'Storage invoice '||r.invoice_no||' is overdue', 'Rs '||to_char(r.outstanding_paise/100.0,'FM99,99,99,990.00')||' was due on '||to_char(r.due_date,'DD Mon YYYY')||'. Your files are safe.', 'stg_overdue:'||r.id);
   perform private.platform_emit('storage.notice', 'stg_overdue:'||r.id, r.school_id, 'storage', jsonb_build_object('priority','high','title','Storage invoice overdue: '||r.school_name,'body', r.invoice_no||', Rs '||to_char(r.outstanding_paise/100.0,'FM99,99,99,990.00')||' to collect'));
  else
   perform private.sub_notify(r.school_id, 'storage_invoice_due', 'info', 'Storage invoice '||r.invoice_no||' is due on '||to_char(r.due_date,'DD Mon YYYY'), 'Rs '||to_char(r.outstanding_paise/100.0,'FM99,99,99,990.00')||' is still to be paid.', 'stg_due:'||r.id);
  end if;
 end loop;
 return jsonb_build_object('invoices', v_n, 'errors', v_err);
end; $$;

------------------------------------------------------------------------------
-- 7. Measuring
------------------------------------------------------------------------------
create or replace function private.stg_measure_data()
returns void language plpgsql security definer set search_path = '' as $$
declare t record; v_total bigint; v_size bigint; v_at timestamptz := now();
begin
 for t in select c.oid, c.relname from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attname = 'school_id' and not a.attisdropped
   where n.nspname = 'public' and c.relkind = 'r' and a.atttypid = 'text'::regtype
    and c.relname !~ '^(platform_|subscription_|storage_|billing_|release_|website_|plan_change|custom_school|school_subscription|school_usage$|school_tenants$)' loop
  execute format('select count(*) from public.%I', t.relname) into v_total;
  v_size := pg_catalog.pg_total_relation_size(t.oid);
  if v_total > 0 then
   execute format('insert into public.storage_data_usage(school_id, table_name, row_count, estimated_bytes, measured_at)
     select x.school_id, %L, count(*), round(%s::numeric * count(*) / %s), $1 from public.%I x join public.school_tenants s on s.school_id = x.school_id group by x.school_id
     on conflict (school_id, table_name) do update set row_count = excluded.row_count, estimated_bytes = excluded.estimated_bytes, measured_at = excluded.measured_at', t.relname, v_size, v_total, t.relname) using v_at;
  end if;
 end loop;
 delete from public.storage_data_usage where measured_at < v_at;
end; $$;

create or replace function private.stg_alert(p_school text, p_step integer, p_percent numeric, p_blocks boolean, cfg public.storage_settings)
returns void language plpgsql security definer set search_path = '' as $$
declare v_name text; v_key text := 'stg_alert:'||p_school||':'||p_step||':'||private.stg_today(); v_body text;
begin
 select school_name into v_name from public.school_tenants where school_id = p_school;
 v_body := case when p_step < 4 then 'Ask RADX for more storage before it is full.'
   when not p_blocks or cfg.limit_policy = 'never_block' then 'Uploads still work. Ask RADX for more storage.'
   when cfg.grace_days = 0 then 'New uploads are paused until you free space or RADX approves more storage.'
   else 'Uploads keep working until '||to_char(private.stg_today() + cfg.grace_days,'DD Mon YYYY')||'. Free space or ask RADX for more storage before then.' end||' Your files are never deleted automatically.';
 perform private.sub_notify(p_school, 'storage_alert', (array['info','warning','critical','critical'])[p_step], case when p_step = 4 then 'Storage limit reached' else 'Storage is '||p_percent||'% full' end, v_body, v_key);
 perform private.platform_emit('storage.notice', v_key, p_school, 'storage', jsonb_build_object('priority', (array['low','normal','high','critical'])[p_step],
   'title', case when p_step = 4 then 'Storage limit reached: ' else 'Storage '||p_percent||'% used: ' end||v_name, 'body', (array['Information','High usage','Critical usage','Limit reached'])[p_step]));
end; $$;

create or replace function private.stg_scan(p_at timestamptz default now())
returns jsonb language plpgsql security definer set search_path = '' as $$
declare cfg public.storage_settings; r record; a jsonb; o public.storage_usage_daily; st public.storage_school_state; v_day date := private.stg_today(p_at); v_alloc bigint; v_pct numeric; v_step int; v_err int := 0;
begin
 if not pg_try_advisory_xact_lock(hashtext('radx_storage_scan')) then return jsonb_build_object('skipped', true); end if;
 select * into cfg from public.storage_settings where id;

 with gone as (delete from public.storage_file_ledger l where not exists (select 1 from storage.objects x where x.id = l.object_id) returning l.school_id, l.is_image, l.bytes)
 insert into public.storage_activity(school_id, at, kind, images, files, bytes) select school_id, p_at, 'delete', count(*) filter (where is_image), count(*) filter (where not is_image), sum(bytes) from gone group by school_id;

 with changed as (select l.object_id, l.school_id, l.is_image, l.bytes as was, coalesce((x.metadata->>'size')::bigint,0) as now from public.storage_file_ledger l join storage.objects x on x.id = l.object_id where l.bytes <> coalesce((x.metadata->>'size')::bigint,0)),
 upd as (update public.storage_file_ledger l set bytes = c.now from changed c where l.object_id = c.object_id)
 insert into public.storage_activity(school_id, at, kind, images, files, bytes) select school_id, p_at, 'size_change', count(*) filter (where is_image), count(*) filter (where not is_image), sum(now - was) from changed group by school_id;

 with added as (insert into public.storage_file_ledger(object_id, school_id, is_image, bytes, stored_at)
   select x.id, t.school_id, coalesce(x.metadata->>'mimetype','') like 'image/%', coalesce((x.metadata->>'size')::bigint,0), coalesce(x.created_at, p_at)
   from storage.objects x join public.school_tenants t on t.school_id = split_part(x.name,'/',1) on conflict (object_id) do nothing returning *),
 big as (insert into public.storage_activity(school_id, at, kind, images, files, bytes) select school_id, stored_at, 'large_upload', is_image::int, (not is_image)::int, bytes from added where bytes >= cfg.large_upload_bytes)
 insert into public.storage_activity(school_id, at, kind, images, files, bytes)
 select school_id, max(stored_at), 'upload', count(*) filter (where is_image), count(*) filter (where not is_image), sum(bytes) from added where bytes < cfg.large_upload_bytes group by school_id, private.stg_today(stored_at);

 for r in select t.school_id, count(l.object_id) filter (where l.is_image)::int as ic, coalesce(sum(l.bytes) filter (where l.is_image),0)::bigint as ib, count(l.object_id) filter (where not l.is_image)::int as fc, coalesce(sum(l.bytes) filter (where not l.is_image),0)::bigint as fb
   from public.school_tenants t left join public.storage_file_ledger l on l.school_id = t.school_id group by t.school_id loop
  begin
   a := private.stg_allowance(r.school_id); v_alloc := (a->>'allocated_bytes')::bigint;
   select * into o from public.storage_usage_daily where school_id = r.school_id and day <= v_day and images_count is not null order by day desc limit 1;
   if o.school_id is not null and o.allocated_bytes is distinct from v_alloc then insert into public.storage_activity(school_id, at, kind, old_bytes, new_bytes) values (r.school_id, p_at, 'limit_change', o.allocated_bytes, v_alloc); end if;
   insert into public.storage_usage_daily(school_id, day, used_bytes, images_count, images_bytes, files_count, files_bytes, allocated_bytes, plan_included_bytes, extra_bytes, measured_at)
   values (r.school_id, v_day, r.ib + r.fb, r.ic, r.ib, r.fc, r.fb, v_alloc, (a->>'plan_included_bytes')::bigint, (a->>'extra_bytes')::bigint, p_at)
   on conflict (school_id, day) do update set used_bytes = excluded.used_bytes, images_count = excluded.images_count, images_bytes = excluded.images_bytes, files_count = excluded.files_count, files_bytes = excluded.files_bytes,
    allocated_bytes = excluded.allocated_bytes, plan_included_bytes = excluded.plan_included_bytes, extra_bytes = excluded.extra_bytes, measured_at = excluded.measured_at;
   v_pct := case when v_alloc > 0 then trunc((r.ib + r.fb) * 100.0 / v_alloc, 1) when v_alloc = 0 and r.ib + r.fb > 0 then 100 else 0 end;
   v_step := case when v_pct >= 100 then 4 when v_pct >= cfg.critical_percent then 3 when v_pct >= cfg.high_percent then 2 when v_pct >= cfg.info_percent then 1 else 0 end;
   insert into public.storage_school_state(school_id) values (r.school_id) on conflict do nothing;
   select * into st from public.storage_school_state where school_id = r.school_id for update;
   if v_step > st.alert_step then perform private.stg_alert(r.school_id, v_step, v_pct, a->>'enforcement' = 'enforce', cfg); end if;
   update public.storage_school_state set alert_step = v_step, last_sync_at = p_at, limit_reached_at = case when v_step = 4 then coalesce(limit_reached_at, p_at) end where school_id = r.school_id;
  exception when others then v_err := v_err + 1; raise warning 'storage scan failed for %: %', r.school_id, sqlerrm; end;
 end loop;
 return jsonb_build_object('errors', v_err);
end; $$;

create or replace function private.stg_tick()
returns void language plpgsql security definer set search_path = '' as $$
begin
 perform private.stg_scan();
 begin
  if not exists (select 1 from public.storage_data_usage where private.stg_today(measured_at) = private.stg_today()) then perform private.stg_measure_data(); end if;
 exception when others then raise warning 'storage data count failed: %', sqlerrm; end;
 perform private.stg_run_billing();
end; $$;

------------------------------------------------------------------------------
-- 8. Limit reached: a grace period before uploads are refused. Files are never deleted.
------------------------------------------------------------------------------
create or replace function private.sub_can_upload(p_path text, p_metadata jsonb)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare v_school text := split_part(p_path,'/',1); e jsonb; c jsonb; v_size bigint; cfg public.storage_settings; v_since timestamptz;
begin
 if not exists (select 1 from public.school_tenants where school_id = v_school) then return true; end if;  -- other policies decide
 e := private.sub_entitlements_tx(v_school);
 if e->>'enforcement' = 'monitor' then return true; end if;
 if not (e->>'can_write')::boolean then return false; end if;
 v_size := greatest(coalesce(nullif(regexp_replace(coalesce(p_metadata->>'size', p_metadata->>'contentLength',''),'[^0-9]','','g'),'')::bigint, 1), 1);
 c := private.sub_limit_check(v_school, 'storage_bytes', v_size, e);
 if (c->>'allowed')::boolean then return true; end if;
 select * into cfg from public.storage_settings where id;
 if cfg.limit_policy = 'never_block' then return true; end if;
 select limit_reached_at into v_since from public.storage_school_state where school_id = v_school;
 return cfg.grace_days > 0 and coalesce(v_since, now()) + make_interval(days => cfg.grace_days) > now()
    and (c->>'used')::bigint + v_size <= (c->>'limit')::bigint * (1 + cfg.grace_extra_percent / 100.0);
end; $$;

------------------------------------------------------------------------------
-- 9. Storage requests: checks before approval, message to the school after the decision
------------------------------------------------------------------------------
create or replace function private.stg_request_decided()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if new.request_type <> 'storage_upgrade' or old.status <> 'pending' or new.status not in ('approved','rejected') then return new; end if;
 if new.status = 'approved' then
  if private.stg_fixed_limit(new.school_id) then raise exception 'This school has a fixed storage limit, so extra storage would change nothing. Remove or raise the fixed limit first.'; end if;
  perform private.sub_notify(new.school_id, 'storage_request', 'success', 'More storage approved', round(new.extra_bytes/1073741824.0,2)||' GB was added to your storage.', 'stg_request:'||new.id);
 else
  perform private.sub_notify(new.school_id, 'storage_request', 'warning', 'Storage request declined', coalesce(nullif(btrim(new.reviewer_note),''), 'RADX did not approve this request.')||' Your current storage has not changed.', 'stg_request:'||new.id);
 end if;
 return new;
end; $$;
create or replace trigger stg_request_decided after update of status on public.school_subscription_requests for each row execute function private.stg_request_decided();

------------------------------------------------------------------------------
-- 10. One storage alert instead of three. The older checks keep everything else they do.
------------------------------------------------------------------------------
do $$
declare v_def text; v_new text;
begin
 v_def := pg_get_functiondef('private.platform_notify_from_event(public.platform_events)'::regprocedure);
 if v_def not like '%''storage.notice''%' then
  v_new := regexp_replace(v_def, '\n\s*else return;', E'\n  when ''storage.notice'' then v_cat:=''storage''; v_pri:=coalesce(e.payload->>''priority'',''normal''); v_title:=coalesce(e.payload->>''title'',''Storage''); v_link:=''/usage/schools/''||e.school_id; v_body := coalesce(e.payload->>''body'','''');\n  else return;');
  if v_new = v_def then raise exception 'platform_notify_from_event has changed: add the storage.notice case by hand'; end if;
  execute v_new;
 end if;
 v_def := pg_get_functiondef('private.platform_collect()'::regprocedure);
 if v_def like '%if v_limit is not null and v_limit > 0 then%' then execute replace(v_def, 'if v_limit is not null and v_limit > 0 then', 'if false then -- storage alerts now come from private.stg_scan');
 elsif v_def not like '%private.stg_scan%' then raise exception 'platform_collect has changed: switch off its storage alert by hand'; end if;
 v_def := pg_get_functiondef('private.sub_run_lifecycle(timestamptz)'::regprocedure);
 if v_def like '%foreach k in array array[''students'',''storage_bytes'',%' then execute replace(v_def, 'foreach k in array array[''students'',''storage_bytes'',', 'foreach k in array array[''students'',');
 elsif v_def not like '%foreach k in array array[''students'',''ai_requests_month''%' then raise exception 'sub_run_lifecycle has changed: remove storage_bytes from its alerts by hand'; end if;
end $$;

do $$ begin
 if exists (select 1 from pg_namespace where nspname = 'cron') and not exists (select 1 from cron.job where jobname = 'radx-storage-metering') then
  perform cron.schedule('radx-storage-metering', '*/5 * * * *', 'select private.stg_tick()');
 end if;
end $$;
do $$ declare f record; begin
 for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname like 'stg\_%' loop execute format('revoke all on function %s from public, anon, authenticated', f.sig); end loop;
end $$;
