-- Subscription, pricing and billing (1/3): catalogue, versions, subscriptions, invoices, payments and history.
--
-- Everything commercial lives in these tables and is edited from RADX Control Center. The rows seeded at the end are
-- starting values only. Money is stored as integer paise. Published plan versions, invoices and history rows cannot be
-- changed after they are written, so a price change never rewrites what a school already agreed to.
--
-- Reused, not duplicated: platform_payments (payments), platform_payment_webhook_events (webhook log),
-- platform_audit_logs + school_audit_logs (audit), platform_discounts (school discounts), storage.objects (storage use),
-- ai_usage_logs (AI use), acadamix_plan_catalog + school_tenants.plan_* (kept in step for the existing screens).
-- No table or column is dropped.

------------------------------------------------------------------------------
-- 1. What can be sold: modules, features, limits
------------------------------------------------------------------------------
create table if not exists public.subscription_modules (
  module_key text primary key check (module_key ~ '^[a-z_]{2,40}$'),
  name text not null,
  sort_order integer not null default 0
);
-- enforcement: server  = the database or an Edge Function refuses the operation
--              screen  = the page or button is locked in the app (the data behind it is the school's own)
--              service = a commercial promise such as priority support; nothing to switch in software
--              planned = the app does not have this feature yet; do not advertise it as available
create table if not exists public.subscription_feature_catalog (
  feature_key text primary key check (feature_key ~ '^[a-z_]+\.[a-z0-9_]+$'),
  module_key text not null references public.subscription_modules(module_key),
  name text not null,
  description text not null default '',
  enforcement text not null check (enforcement in ('server','screen','service','planned')),
  sort_order integer not null default 0
);
create index if not exists subscription_feature_catalog_module_idx on public.subscription_feature_catalog(module_key, sort_order);
create table if not exists public.subscription_limit_catalog (
  limit_key text primary key check (limit_key ~ '^[a-z_]{2,40}$'),
  name text not null,
  description text not null default '',
  unit text not null default 'count' check (unit in ('count','bytes')),
  enforcement text not null check (enforcement in ('server','planned')),
  sort_order integer not null default 0
);

------------------------------------------------------------------------------
-- 2. Plans and immutable versions
------------------------------------------------------------------------------
create table if not exists public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z][A-Z0-9_]{1,29}$'),
  category text not null default 'standard' check (category in ('trial','standard','enterprise','promotional')),
  status text not null default 'draft' check (status in ('draft','published','archived')),
  is_active boolean not null default true,
  visibility text not null default 'public' check (visibility in ('public','hidden')),
  is_recommended boolean not null default false,
  sort_order integer not null default 100,
  effective_from timestamptz,
  effective_until timestamptz,
  current_version_id uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (effective_until is null or effective_from is null or effective_until > effective_from)
);
create table if not exists public.subscription_plan_versions (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.subscription_plans(id) on delete cascade,
  version_no integer not null check (version_no > 0),
  status text not null default 'draft' check (status in ('draft','published','superseded')),
  name text not null check (length(btrim(name)) between 2 and 80),
  description text not null default '',
  icon text not null default 'package',
  labels text[] not null default '{}',
  highlights text[] not null default '{}',
  currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  gst_rate_bp integer not null default 1800 check (gst_rate_bp between 0 and 10000),
  trial_days integer check (trial_days between 1 and 365),
  trial_eligible boolean not null default true,
  renewal_allowed boolean not null default true,
  change_note text,
  created_by uuid,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  published_by uuid,
  unique (plan_id, version_no)
);
create unique index if not exists subscription_plan_versions_one_draft on public.subscription_plan_versions(plan_id) where status = 'draft';
create unique index if not exists subscription_plan_versions_one_live on public.subscription_plan_versions(plan_id) where status = 'published';
do $$ begin
 if not exists (select 1 from pg_constraint where conname = 'subscription_plans_current_version_fk') then
  alter table public.subscription_plans add constraint subscription_plans_current_version_fk
   foreign key (current_version_id) references public.subscription_plan_versions(id) deferrable initially deferred;
 end if;
end $$;
create table if not exists public.subscription_plan_prices (
  version_id uuid not null references public.subscription_plan_versions(id) on delete cascade,
  billing_interval text not null check (billing_interval in ('monthly','quarterly','half_yearly','yearly','custom')),
  months integer not null check (months between 1 and 60),
  is_enabled boolean not null default false,
  amount_paise bigint check (amount_paise >= 0),
  discount_bp integer not null default 0 check (discount_bp between 0 and 10000),
  promo_amount_paise bigint check (promo_amount_paise >= 0),
  promo_starts_at timestamptz,
  promo_ends_at timestamptz,
  primary key (version_id, billing_interval),
  check (not is_enabled or amount_paise is not null),
  check (promo_amount_paise is null or (promo_starts_at is not null and promo_ends_at > promo_starts_at)),
  check ((billing_interval = 'monthly' and months = 1) or (billing_interval = 'quarterly' and months = 3)
      or (billing_interval = 'half_yearly' and months = 6) or (billing_interval = 'yearly' and months = 12) or billing_interval = 'custom')
);
create table if not exists public.subscription_plan_features (
  version_id uuid not null references public.subscription_plan_versions(id) on delete cascade,
  feature_key text not null references public.subscription_feature_catalog(feature_key),
  is_enabled boolean not null default false,
  primary key (version_id, feature_key)
);
create table if not exists public.subscription_plan_limits (
  version_id uuid not null references public.subscription_plan_versions(id) on delete cascade,
  limit_key text not null references public.subscription_limit_catalog(limit_key),
  limit_value bigint check (limit_value >= 0),
  is_unlimited boolean not null default false,
  primary key (version_id, limit_key),
  check (is_unlimited = (limit_value is null))
);

------------------------------------------------------------------------------
-- 3. Add-ons (same versioning rule)
------------------------------------------------------------------------------
create table if not exists public.subscription_addons (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z][A-Z0-9_]{1,39}$'),
  status text not null default 'draft' check (status in ('draft','published','archived')),
  is_active boolean not null default true,
  sort_order integer not null default 100,
  current_version_id uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.subscription_addon_versions (
  id uuid primary key default gen_random_uuid(),
  addon_id uuid not null references public.subscription_addons(id) on delete cascade,
  version_no integer not null check (version_no > 0),
  name text not null check (length(btrim(name)) between 2 and 80),
  description text not null default '',
  currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  monthly_price_paise bigint check (monthly_price_paise >= 0),      -- null = priced individually by RADX
  allowed_intervals text[] not null default '{monthly,quarterly,half_yearly,yearly,custom}',
  gst_rate_bp integer not null default 1800 check (gst_rate_bp between 0 and 10000),
  max_quantity integer not null default 10 check (max_quantity between 1 and 1000),
  eligible_plan_codes text[] not null default '{}',                 -- empty = every paid plan
  grant_limits jsonb not null default '{}'::jsonb check (jsonb_typeof(grant_limits) = 'object'),
  grant_features text[] not null default '{}',
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (addon_id, version_no)
);
do $$ begin
 if not exists (select 1 from pg_constraint where conname = 'subscription_addons_current_version_fk') then
  alter table public.subscription_addons add constraint subscription_addons_current_version_fk
   foreign key (current_version_id) references public.subscription_addon_versions(id) deferrable initially deferred;
 end if;
end $$;

------------------------------------------------------------------------------
-- 4. Business settings (one row)
------------------------------------------------------------------------------
create table if not exists public.subscription_settings (
  id boolean primary key default true check (id),
  trial_enabled boolean not null default true,
  trial_plan_code text not null default 'BASIC',
  trial_conversion text not null default 'after_trial' check (trial_conversion in ('after_trial','immediate')),
  trial_reminder_days integer[] not null default '{7,3,1}',
  max_trial_extension_days integer not null default 90 check (max_trial_extension_days between 0 and 365),
  grace_days integer not null default 7 check (grace_days between 0 and 90),
  renewal_window_days integer not null default 30 check (renewal_window_days between 1 and 120),
  renewal_reminder_days integer[] not null default '{15,7,1}',
  price_change_notice_days integer not null default 30 check (price_change_notice_days between 0 and 180),
  proration_enabled boolean not null default true,
  expiry_mode text not null default 'read_only' check (expiry_mode in ('read_only','limited','full')),
  expiry_allowed_features text[] not null default '{}',
  usage_warn_percent integer not null default 80 check (usage_warn_percent between 10 and 99),
  inactive_statuses text[] not null default '{inactive,archived,deleted,transferred,left,withdrawn,alumni,graduated,resigned}',
  default_enforcement text not null default 'enforce' check (default_enforcement in ('enforce','monitor')),
  gst_enabled boolean not null default false,
  seller_legal_name text not null default 'RADX',
  seller_gstin text check (seller_gstin is null or seller_gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),
  seller_address text not null default '',
  seller_state text not null default '',
  sac_code text check (sac_code is null or sac_code ~ '^[0-9]{4,8}$'),
  invoice_prefix text not null default 'RADX' check (invoice_prefix ~ '^[A-Z0-9]{1,4}$'),
  credit_note_prefix text not null default 'RCN' check (credit_note_prefix ~ '^[A-Z0-9]{1,4}$'),
  invoice_footer text not null default '',
  notifications jsonb not null default '{}'::jsonb check (jsonb_typeof(notifications) = 'object'),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  check (not gst_enabled or (seller_gstin is not null and length(btrim(seller_state)) > 1 and length(btrim(seller_address)) > 5)),
  check (invoice_prefix <> credit_note_prefix)
);
insert into public.subscription_settings(id) values (true) on conflict (id) do nothing;

------------------------------------------------------------------------------
-- 5. School subscriptions
------------------------------------------------------------------------------
create table if not exists public.school_subscriptions (
  id uuid primary key default gen_random_uuid(),
  school_id text not null unique references public.school_tenants(school_id) on update cascade on delete restrict,
  plan_id uuid not null references public.subscription_plans(id),
  plan_version_id uuid not null references public.subscription_plan_versions(id),
  status text not null check (status in ('trial','active','payment_pending','past_due','grace_period','cancellation_scheduled','cancelled','expired','suspended')),
  billing_interval text check (billing_interval in ('monthly','quarterly','half_yearly','yearly','custom')),
  interval_months integer check (interval_months between 1 and 60),
  currency text not null default 'INR',
  price_paise bigint not null default 0 check (price_paise >= 0),     -- recurring plan price per interval, before tax
  billing_basis text not null default 'none' check (billing_basis in ('none','paid','complimentary')),
  period_paid_paise bigint not null default 0 check (period_paid_paise >= 0),
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  current_period_start timestamptz,
  current_period_end timestamptz,
  grace_ends_at timestamptz,
  access_until timestamptz,                                           -- temporary access granted by RADX
  cancel_requested_at timestamptz,
  cancel_reason text,
  cancelled_at timestamptz,
  -- change that takes effect at the next renewal (downgrade, or a migration started by RADX)
  pending_plan_id uuid references public.subscription_plans(id),
  pending_version_id uuid references public.subscription_plan_versions(id),
  pending_interval text check (pending_interval in ('monthly','quarterly','half_yearly','yearly','custom')),
  pending_not_before timestamptz,
  pending_source text check (pending_source in ('school','radx')),
  -- renewal already paid for a different plan: applied when the current period ends
  next_attempt_id uuid,
  enforcement text not null default 'enforce' check (enforcement in ('enforce','monitor')),
  admin_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists school_subscriptions_plan_idx on public.school_subscriptions(plan_id, status);
create index if not exists school_subscriptions_version_idx on public.school_subscriptions(plan_version_id);
create index if not exists school_subscriptions_period_idx on public.school_subscriptions(current_period_end) where current_period_end is not null;
create index if not exists school_subscriptions_trial_idx on public.school_subscriptions(trial_ends_at) where status = 'trial';

create table if not exists public.school_subscription_addons (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on update cascade on delete restrict,
  addon_id uuid not null references public.subscription_addons(id),
  addon_version_id uuid not null references public.subscription_addon_versions(id),
  quantity integer not null default 1 check (quantity between 1 and 1000),
  monthly_price_paise bigint not null default 0 check (monthly_price_paise >= 0),
  billing_basis text not null default 'paid' check (billing_basis in ('paid','complimentary')),
  status text not null default 'active' check (status in ('active','cancelled','expired')),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  attempt_id uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists school_subscription_addons_one_active on public.school_subscription_addons(school_id, addon_id) where status = 'active';

create table if not exists public.custom_school_entitlements (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on update cascade on delete restrict,
  feature_key text references public.subscription_feature_catalog(feature_key),
  feature_enabled boolean,
  limit_key text references public.subscription_limit_catalog(limit_key),
  limit_mode text check (limit_mode in ('set','add')),
  limit_value bigint check (limit_value >= 0),
  is_unlimited boolean not null default false,
  valid_until timestamptz,
  status text not null default 'active' check (status in ('active','revoked')),
  reason text not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  revoked_by uuid,
  revoked_at timestamptz,
  check ((feature_key is not null and feature_enabled is not null and limit_key is null)
      or (limit_key is not null and feature_key is null and limit_mode is not null and is_unlimited = (limit_value is null) and not (is_unlimited and limit_mode = 'add')))
);
create unique index if not exists custom_school_entitlements_feature_uq on public.custom_school_entitlements(school_id, feature_key) where status = 'active' and feature_key is not null;
create unique index if not exists custom_school_entitlements_limit_uq on public.custom_school_entitlements(school_id, limit_key, limit_mode) where status = 'active' and limit_key is not null;

create table if not exists public.subscription_negotiated_prices (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on update cascade on delete restrict,
  plan_id uuid not null references public.subscription_plans(id),
  billing_interval text not null check (billing_interval in ('monthly','quarterly','half_yearly','yearly','custom')),
  months integer not null check (months between 1 and 60),
  amount_paise bigint not null check (amount_paise >= 0),
  valid_until timestamptz,
  status text not null default 'active' check (status in ('active','revoked')),
  reason text not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  revoked_by uuid,
  revoked_at timestamptz
);
create unique index if not exists subscription_negotiated_prices_uq on public.subscription_negotiated_prices(school_id, plan_id, billing_interval) where status = 'active';

create table if not exists public.subscription_billing_profiles (
  school_id text primary key references public.school_tenants(school_id) on update cascade on delete restrict,
  legal_name text not null check (length(btrim(legal_name)) between 2 and 160),
  gstin text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),
  address text not null check (length(btrim(address)) between 5 and 400),
  state text not null check (length(btrim(state)) between 2 and 60),
  pincode text check (pincode is null or pincode ~ '^[0-9]{6}$'),
  email text check (email is null or email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  phone text check (phone is null or phone ~ '^[0-9+ -]{7,20}$'),
  updated_by uuid,
  updated_at timestamptz not null default now()
);

------------------------------------------------------------------------------
-- 6. Checkout, payments, invoices, refunds
------------------------------------------------------------------------------
create table if not exists public.subscription_payment_attempts (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on update cascade on delete restrict,
  kind text not null check (kind in ('purchase','upgrade','renewal','addon')),
  provider text not null default 'razorpay' check (provider in ('razorpay','offline')),
  provider_order_id text unique,
  status text not null default 'created' check (status in ('created','failed','paid','superseded','expired','review')),
  quote jsonb not null,                                              -- exact server-side calculation shown to the school
  amount_paise bigint not null check (amount_paise >= 0),
  currency text not null default 'INR',
  failure_reason text,
  failure_count integer not null default 0,
  created_by uuid,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists subscription_payment_attempts_school_idx on public.subscription_payment_attempts(school_id, created_at desc);
create index if not exists subscription_payment_attempts_open_idx on public.subscription_payment_attempts(created_at) where status in ('created','failed');

alter table public.platform_payments
  add column if not exists amount_paise bigint,
  add column if not exists refunded_paise bigint not null default 0,
  add column if not exists attempt_id uuid references public.subscription_payment_attempts(id),
  add column if not exists method text,
  add column if not exists needs_review boolean not null default false,
  add column if not exists review_note text,
  add column if not exists recorded_by uuid;

create table if not exists public.subscription_invoice_counters (
  doc_type text not null check (doc_type in ('invoice','credit_note')),
  financial_year text not null,
  last_no integer not null default 0,
  primary key (doc_type, financial_year)
);
create table if not exists public.subscription_invoices (
  id uuid primary key default gen_random_uuid(),
  doc_type text not null default 'invoice' check (doc_type in ('invoice','credit_note')),
  invoice_no text not null unique check (length(invoice_no) <= 16),
  financial_year text not null,
  school_id text not null references public.school_tenants(school_id) on update cascade on delete restrict,
  attempt_id uuid references public.subscription_payment_attempts(id),
  payment_id uuid references public.platform_payments(id),
  original_invoice_id uuid references public.subscription_invoices(id),
  seller jsonb not null,
  buyer jsonb not null,
  lines jsonb not null,
  currency text not null default 'INR',
  subtotal_paise bigint not null check (subtotal_paise >= 0),
  discount_paise bigint not null default 0 check (discount_paise >= 0),
  taxable_paise bigint not null check (taxable_paise >= 0),
  cgst_paise bigint not null default 0 check (cgst_paise >= 0),
  sgst_paise bigint not null default 0 check (sgst_paise >= 0),
  igst_paise bigint not null default 0 check (igst_paise >= 0),
  tax_note text not null default '',
  total_paise bigint not null check (total_paise >= 0),
  period_start timestamptz,
  period_end timestamptz,
  reason text,
  issued_at timestamptz not null default now(),
  check (total_paise = taxable_paise + cgst_paise + sgst_paise + igst_paise),
  check ((doc_type = 'credit_note') = (original_invoice_id is not null))
);
create index if not exists subscription_invoices_school_idx on public.subscription_invoices(school_id, issued_at desc);
create unique index if not exists subscription_invoices_attempt_uq on public.subscription_invoices(attempt_id) where doc_type = 'invoice' and attempt_id is not null;

create table if not exists public.subscription_refunds (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.platform_payments(id),
  school_id text references public.school_tenants(school_id) on update cascade on delete restrict,
  provider_refund_id text unique,
  amount_paise bigint not null check (amount_paise > 0),
  status text not null default 'requested' check (status in ('requested','pending','processed','failed')),
  reason text not null default '',
  requested_by uuid,
  credit_note_id uuid references public.subscription_invoices(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists subscription_refunds_payment_idx on public.subscription_refunds(payment_id);

------------------------------------------------------------------------------
-- 7. History, usage and notifications
------------------------------------------------------------------------------
create table if not exists public.subscription_events (
  id bigserial primary key,
  school_id text references public.school_tenants(school_id) on update cascade on delete restrict,
  event_type text not null,
  dedupe_key text unique,
  actor_type text not null default 'system' check (actor_type in ('system','school','radx','payment')),
  actor_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists subscription_events_school_idx on public.subscription_events(school_id, created_at desc);
create index if not exists subscription_events_type_idx on public.subscription_events(event_type, created_at desc);

create table if not exists public.plan_change_history (
  id bigserial primary key,
  school_id text not null references public.school_tenants(school_id) on update cascade on delete restrict,
  change_type text not null check (change_type in ('trial_started','trial_converted','purchase','upgrade','downgrade','renewal','version_change','reactivation','admin_change')),
  from_version_id uuid references public.subscription_plan_versions(id),
  to_version_id uuid references public.subscription_plan_versions(id),
  from_price_paise bigint,
  to_price_paise bigint,
  from_months integer,
  to_months integer,
  actor_type text not null check (actor_type in ('system','school','radx','payment')),
  actor_id uuid,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists plan_change_history_school_idx on public.plan_change_history(school_id, created_at desc);

create table if not exists public.subscription_price_history (
  id bigserial primary key,
  item_type text not null check (item_type in ('plan','addon')),
  item_code text not null,
  version_no integer not null,
  billing_interval text not null,
  old_amount_paise bigint,
  new_amount_paise bigint,
  changed_by uuid,
  reason text,
  created_at timestamptz not null default now()
);
create index if not exists subscription_price_history_item_idx on public.subscription_price_history(item_type, item_code, created_at desc);

create table if not exists public.school_usage (
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  usage_date date not null,
  usage jsonb not null,
  recorded_at timestamptz not null default now(),
  primary key (school_id, usage_date)
);

create table if not exists public.billing_notifications (
  id bigserial primary key,
  school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
  kind text not null,
  severity text not null default 'info' check (severity in ('info','success','warning','critical')),
  title text not null,
  body text not null default '',
  dedupe_key text not null unique,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists billing_notifications_school_idx on public.billing_notifications(school_id, created_at desc);

------------------------------------------------------------------------------
-- 8. Immutability
------------------------------------------------------------------------------
create or replace function private.sub_block_changes()
returns trigger language plpgsql set search_path = '' as $$
begin
 raise exception '% is a permanent record and cannot be changed or deleted', tg_table_name using errcode = '23514';
end; $$;
do $$ declare t text; begin
 foreach t in array array['subscription_invoices','subscription_events','plan_change_history','subscription_price_history','subscription_addon_versions'] loop
  execute format('create or replace trigger sub_immutable before update or delete on public.%I for each row execute function private.sub_block_changes()', t);
 end loop;
end $$;
-- A version is editable only while it is a draft. After publishing, the only change allowed is published -> superseded.
create or replace function private.sub_guard_version()
returns trigger language plpgsql set search_path = '' as $$
begin
 if old.status = 'draft' then return case when tg_op = 'DELETE' then old else new end; end if;
 if tg_op = 'UPDATE' and old.status in ('published','superseded') and new.status in ('published','superseded')
    and (to_jsonb(new) - 'status') = (to_jsonb(old) - 'status') then return new; end if;
 raise exception 'Published plan versions cannot be changed. Create a new version instead.' using errcode = '23514';
end; $$;
create or replace trigger sub_guard_version before update or delete on public.subscription_plan_versions for each row execute function private.sub_guard_version();
create or replace function private.sub_guard_version_child()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_status text;
begin
 if tg_op = 'DELETE' then v_id := old.version_id; else v_id := new.version_id; end if;
 if tg_op = 'UPDATE' and new.version_id <> old.version_id then raise exception 'A row cannot move to another plan version' using errcode = '23514'; end if;
 select status into v_status from public.subscription_plan_versions where id = v_id;
 if v_status is distinct from 'draft' and v_status is not null then
  raise exception 'Published plan versions cannot be changed. Create a new version instead.' using errcode = '23514';
 end if;
 return case when tg_op = 'DELETE' then old else new end;
end; $$;
do $$ declare t text; begin
 foreach t in array array['subscription_plan_prices','subscription_plan_features','subscription_plan_limits'] loop
  execute format('create or replace trigger sub_guard_version_child before insert or update or delete on public.%I for each row execute function private.sub_guard_version_child()', t);
 end loop;
end $$;

------------------------------------------------------------------------------
-- 9. No direct access: every read and write goes through checked functions
------------------------------------------------------------------------------
do $$ declare t text; begin
 foreach t in array array['subscription_modules','subscription_feature_catalog','subscription_limit_catalog','subscription_plans','subscription_plan_versions',
  'subscription_plan_prices','subscription_plan_features','subscription_plan_limits','subscription_addons','subscription_addon_versions','subscription_settings',
  'school_subscriptions','school_subscription_addons','custom_school_entitlements','subscription_negotiated_prices','subscription_billing_profiles',
  'subscription_payment_attempts','subscription_invoice_counters','subscription_invoices','subscription_refunds','subscription_events','plan_change_history',
  'subscription_price_history','school_usage','billing_notifications'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on public.%I from anon, authenticated', t);
  execute format('grant select, insert, update, delete on public.%I to service_role', t);
 end loop;
end $$;
grant usage, select on all sequences in schema public to service_role;

------------------------------------------------------------------------------
-- 10. Existing objects: let plan codes be created by RADX instead of being fixed in a CHECK
------------------------------------------------------------------------------
alter table public.school_tenants drop constraint if exists school_tenants_plan_code_check;
alter table public.acadamix_plan_catalog drop constraint if exists acadamix_plan_catalog_plan_code_check;

insert into public.platform_permissions(code, module, description, is_sensitive) values
 ('subscriptions.manage','Subscription Management','Create and publish packages, prices, features, limits, add-ons, trial and tax rules',true)
on conflict (code) do nothing;
-- Only the Super Owner holds it by default. Billing administrators keep billing.manage for individual schools.

------------------------------------------------------------------------------
-- 11. Starting catalogue (editable in RADX Control Center; never re-applied over later edits)
------------------------------------------------------------------------------
insert into public.subscription_modules(module_key, name, sort_order) values
 ('overview','Overview',1),('admission','Admission',2),('academic','Academic',3),('transport','Transport',4),('peoples','Peoples',5),
 ('finance','Finance',6),('connectors','Connectors',7),('settings','Settings',8),('school_design','School Design',9),('ai','AI Assistant',10),
 ('reports','Reports',11),('analytics','Analytics',12),('integrations','Integrations',13),('api','API Access',14),('campus','Multi-Campus Management',15)
on conflict (module_key) do nothing;

drop table if exists pg_temp.sub_seed;
create temporary table sub_seed(key text, module text, name text, enforcement text, plans text, descr text, ord serial);
-- plans: T = Basic trial, S = Starter, P = Pro, M = Premium, C = Enterprise
insert into sub_seed(key, module, name, enforcement, plans, descr) values
 ('overview.dashboard','overview','Overview dashboard','screen','TSPMC','School dashboard'),
 ('admission.students','admission','Student admissions','server','TSPMC','Create and edit student records'),
 ('admission.employees','admission','Teacher, staff, driver and cleaner records','server','TSPMC','Create and edit employee records'),
 ('admission.documents','admission','Admission documents','server','TSPMC','Upload required documents'),
 ('academic.standards','academic','Standards and sections','screen','TSPMC','Classes, sections and groups'),
 ('academic.subjects','academic','Subjects','server','TSPMC','Subject management'),
 ('academic.timetable','academic','Basic timetable','server','TSPMC','Periods, rooms and timetable'),
 ('academic.timetable_advanced','academic','Advanced timetable','server','TPMC','Automatic timetable, fixed blocks and substitute teachers'),
 ('academic.combined_classes','academic','Combined class scheduling','planned','PMC','Teach two classes together'),
 ('academic.exams','academic','Exam schedule','server','TSPMC','Create and publish exam schedules'),
 ('academic.exams_advanced','academic','Advanced examinations','server','TPMC','Automatic exam planning'),
 ('academic.attendance','academic','Attendance','server','TSPMC','Mark and save attendance'),
 ('academic.qr_attendance','academic','QR attendance','screen','TSPMC','Classroom QR codes and teacher QR attendance'),
 ('academic.attendance_reports','academic','Attendance reports','screen','TSPMC','Attendance reports page'),
 ('academic.attendance_reports_advanced','academic','Advanced attendance reports','planned','PMC','Trends and comparisons'),
 ('academic.performance','academic','Student performance','screen','TSPMC','Student performance page'),
 ('academic.performance_advanced','academic','Advanced student performance','planned','PMC','Trends and comparisons'),
 ('academic.marks','academic','Marks entry','server','TSPMC','Enter exam marks'),
 ('academic.seat_allotment','academic','Seat allotment','server','MC','Allot exam seats to students'),
 ('transport.management','transport','Transport management','server','TSPMC','Routes, stops, buses and student allotment'),
 ('transport.live_tracking','transport','Live bus tracking','server','TPMC','GPS devices and live map'),
 ('peoples.records','peoples','People records','screen','TSPMC','Students, teachers, staff, drivers and cleaners'),
 ('peoples.teacher_allotment','peoples','Teacher allotment','server','TSPMC','Assign teachers to classes'),
 ('peoples.announcements','peoples','Announcements','server','TSPMC','Send school announcements'),
 ('peoples.parent_book','peoples','Parent book','screen','TSPMC','Parent details'),
 ('finance.fee_structures','finance','Fee structures','server','TSPMC','Set up fees'),
 ('finance.fees','finance','Fee collection and receipts','server','TSPMC','Collect fees, payment history and receipts'),
 ('finance.advanced','finance','Advanced finance','planned','PMC','Advanced finance tools'),
 ('finance.expenses','finance','Expense management','planned','PMC','Record school expenses'),
 ('connectors.sms','connectors','SMS connector','server','PMC','Connect the school''s own SMS account. Provider fees are separate.'),
 ('connectors.whatsapp','connectors','WhatsApp Business connector','server','PMC','Connect the school''s own WhatsApp Business account. Provider fees are separate.'),
 ('settings.school','settings','School settings','screen','TSPMC','School profile and common setup'),
 ('settings.users','settings','Staff logins and basic roles','server','TSPMC','Create staff logins'),
 ('settings.permissions_advanced','settings','Advanced staff permissions','server','TPMC','Change the page list of each role'),
 ('settings.audit_log','settings','Audit log','screen','TPMC','Record of administrative activity'),
 ('settings.priority_support','settings','Priority support','service','PMC','Faster replies from RADX'),
 ('settings.technical_support','settings','Priority technical support','service','MC','Direct technical help'),
 ('settings.dedicated_support','settings','Dedicated onboarding and support','service','C','Named RADX contact'),
 ('school_design.workspace','school_design','School Design workspace','server','MC','2D floor plans, rooms, floors and benches'),
 ('school_design.view_3d','school_design','3D room view','screen','MC','Walk through rooms in 3D'),
 ('school_design.exam_seating','school_design','Dynamic exam seating','server','MC','Seat students from the school design'),
 ('school_design.seating_prints','school_design','Seating and invigilator printouts','screen','MC','Room plans, student lists and invigilator sheets'),
 ('ai.assistant','ai','AI Assistant','server','TMC','Ask questions about school data, within the monthly allowance'),
 ('ai.record_creation','ai','AI-assisted record creation','server','MC','Prepare admissions and employee records with AI'),
 ('ai.documents','ai','AI school documents','server','MC','Add documents the assistant can use'),
 ('reports.basic','reports','Basic reports','screen','TSPMC','Standard reports'),
 ('reports.exports','reports','Data exports','screen','TPMC','Download school data'),
 ('reports.advanced','reports','Advanced reports','planned','MC','Extended report builder'),
 ('analytics.advanced','analytics','Advanced analytics','planned','MC','School performance analytics'),
 ('integrations.custom','integrations','Custom integrations','service','C','Built by RADX for the school'),
 ('api.access','api','API access','planned','C','Use Acadamix data from other systems'),
 ('campus.multi','campus','Multiple campuses','planned','C','Manage several campuses'),
 ('campus.group_dashboard','campus','School-group dashboard','planned','C','One dashboard for all campuses');
insert into public.subscription_feature_catalog(feature_key, module_key, name, description, enforcement, sort_order)
select key, module, name, descr, enforcement, ord from sub_seed on conflict (feature_key) do nothing;

insert into public.subscription_limit_catalog(limit_key, name, description, unit, enforcement, sort_order) values
 ('students','Active students','Student records that are not archived, transferred, left or inactive','count','server',1),
 ('staff_records','Active staff records','Teachers, staff, drivers and cleaners that are not inactive or resigned','count','server',2),
 ('staff_accounts','Staff logins','Active login accounts besides the school Admin','count','server',3),
 ('storage_bytes','File storage','All files stored by the school','bytes','server',4),
 ('ai_requests_month','AI requests per month','Counted per calendar month, India time','count','server',5),
 ('ai_tokens_month','AI tokens per month','Input and output tokens per calendar month, India time','count','server',6),
 ('sms_month','SMS per month','Messages queued through the school''s own SMS account','count','server',7),
 ('campuses','Campuses','Acadamix has one campus per school today','count','server',8),
 ('api_requests_month','API requests per month','For the future school API','count','planned',9)
on conflict (limit_key) do nothing;

do $$
declare p record; v_plan uuid; v_ver uuid; gb constant bigint := 1073741824;
begin
 if exists (select 1 from public.subscription_plans) then return; end if;
 for p in select * from (values
  ('BASIC','trial','T',1,'Basic (free trial)','Try Acadamix with your own school data before you buy.','sparkles',14,false,
     null::bigint,null::bigint, '{"students":200,"staff_records":50,"staff_accounts":10,"storage_bytes":1073741824,"ai_requests_month":50,"ai_tokens_month":300000,"sms_month":0,"campuses":1,"api_requests_month":0}'::jsonb,'public'),
  ('STARTER','standard','S',2,'Starter','Records, attendance, exams, transport and fees for a small school.','school',null,false,
     149900,1499000,'{"students":300,"staff_records":null,"staff_accounts":null,"storage_bytes":5368709120,"ai_requests_month":0,"ai_tokens_month":0,"sms_month":0,"campuses":1,"api_requests_month":0}','public'),
  ('PRO','standard','P',3,'Pro','Automatic timetables, exam planning, live tracking, SMS and WhatsApp connectors.','rocket',null,true,
     349900,3499000,'{"students":1000,"staff_records":null,"staff_accounts":null,"storage_bytes":16106127360,"ai_requests_month":0,"ai_tokens_month":0,"sms_month":null,"campuses":1,"api_requests_month":0}','public'),
  ('PREMIUM','standard','M',4,'Premium','Everything in Pro, with School Design, exam seating and the AI Assistant.','crown',null,false,
     699900,6999000,'{"students":2500,"staff_records":null,"staff_accounts":null,"storage_bytes":53687091200,"ai_requests_month":1000,"ai_tokens_month":5000000,"sms_month":null,"campuses":1,"api_requests_month":0}','public'),
  ('CUSTOM','enterprise','C',5,'Enterprise','For large schools and school groups. RADX agrees the price and limits with you.','building',null,false,
     null,null,'{"students":10000,"staff_records":null,"staff_accounts":null,"storage_bytes":214748364800,"ai_requests_month":5000,"ai_tokens_month":25000000,"sms_month":null,"campuses":1,"api_requests_month":0}','public')
 ) as x(code,category,letter,ord,name,descr,icon,trial_days,rec,monthly,yearly,limits,vis) loop
  insert into public.subscription_plans(code, category, status, visibility, is_recommended, sort_order)
   values (p.code, p.category, 'published', p.vis, p.rec, p.ord) returning id into v_plan;
  insert into public.subscription_plan_versions(plan_id, version_no, status, name, description, icon, trial_days, change_note)
   values (v_plan, 1, 'draft', p.name, p.descr, p.icon, p.trial_days, 'Starting configuration') returning id into v_ver;
  insert into public.subscription_plan_prices(version_id, billing_interval, months, is_enabled, amount_paise) values
   (v_ver,'monthly',1,p.monthly is not null,p.monthly),(v_ver,'quarterly',3,false,null),(v_ver,'half_yearly',6,false,null),(v_ver,'yearly',12,p.yearly is not null,p.yearly);
  insert into public.subscription_plan_features(version_id, feature_key, is_enabled) select v_ver, key, position(p.letter in plans) > 0 from sub_seed;
  insert into public.subscription_plan_limits(version_id, limit_key, limit_value, is_unlimited)
   select v_ver, k, (nullif(v,'null'::jsonb)#>>'{}')::bigint, v = 'null'::jsonb from jsonb_each(p.limits) as e(k, v);
  update public.subscription_plan_versions set status = 'published', published_at = now() where id = v_ver;
  update public.subscription_plans set current_version_id = v_ver where id = v_plan;
  insert into public.subscription_price_history(item_type, item_code, version_no, billing_interval, new_amount_paise, reason)
   select 'plan', p.code, 1, billing_interval, amount_paise, 'Starting price' from public.subscription_plan_prices where version_id = v_ver and amount_paise is not null;
 end loop;

 for p in select * from (values
  ('STORAGE_25GB',1,'Additional 25 GB storage','Adds 25 GB of file storage.',49900::bigint,'{"storage_bytes":26843545600}'::jsonb,'{}'::text[],'{}'::text[],'published',40),
  ('AI_EXTRA',2,'Extra AI usage','Adds 500 AI requests a month.',49900,'{"ai_requests_month":500,"ai_tokens_month":2500000}','{}','{PREMIUM,CUSTOM}','published',20),
  ('AI_ADVANCED',3,'Advanced AI usage','Turns on the AI Assistant and adds 1,200 AI requests a month.',99900,'{"ai_requests_month":1200,"ai_tokens_month":6000000}','{ai.assistant,ai.record_creation}','{PRO,PREMIUM,CUSTOM}','published',20),
  ('EXTRA_CAMPUS',4,'Additional campus','One more campus. Starting price.',149900,'{"campuses":1}','{campus.multi}','{CUSTOM}','draft',50),
  ('ADVANCED_REPORTS',5,'Advanced reports','Extended reports.',49900,'{}','{reports.advanced}','{}','draft',1),
  ('API_ACCESS',6,'API access','Priced individually by RADX.',null,'{}','{api.access}','{}','draft',1),
  ('CUSTOM_INTEGRATION',7,'Custom integration','Priced individually by RADX.',null,'{}','{integrations.custom}','{}','draft',10)
 ) as x(code,ord,name,descr,price,limits,feats,plans,status,maxq) loop
  insert into public.subscription_addons(code, status, sort_order) values (p.code, p.status, p.ord) returning id into v_plan;
  insert into public.subscription_addon_versions(addon_id, version_no, name, description, monthly_price_paise, max_quantity, eligible_plan_codes, grant_limits, grant_features)
   values (v_plan, 1, p.name, p.descr, p.price, p.maxq, p.plans, p.limits, p.feats) returning id into v_ver;
  update public.subscription_addons set current_version_id = v_ver where id = v_plan;
  if p.price is not null then
   insert into public.subscription_price_history(item_type, item_code, version_no, billing_interval, new_amount_paise, reason) values ('addon', p.code, 1, 'monthly', p.price, 'Starting price');
  end if;
 end loop;
end $$;
drop table if exists pg_temp.sub_seed;
