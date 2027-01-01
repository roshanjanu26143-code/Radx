-- School Admin reset: clear operational school records without removing
-- the tenant identity or its primary Admin Auth account.
alter table public.school_lifecycle_requests
  drop constraint if exists school_lifecycle_requests_request_type_check;
alter table public.school_lifecycle_requests
  add constraint school_lifecycle_requests_request_type_check
  check (request_type in ('company_delete','school_delete','school_reset'));

create or replace function public.school_request_reset(p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_school public.school_tenants;
  v_request public.school_lifecycle_requests;
  v_reason text := btrim(coalesce(p_reason,''));
begin
  if v_user is null then
    raise exception 'Sign in as this school Admin first' using errcode='42501';
  end if;
  if length(v_reason) < 5 or length(v_reason) > 1000 then
    raise exception 'Enter a reason between 5 and 1000 characters';
  end if;

  select * into v_school
    from public.school_tenants
   where admin_user_id = v_user
   for update;

  if v_school.school_id is null then
    raise exception 'Only the registered school Admin can reset this school' using errcode='42501';
  end if;

  if exists (
    select 1 from public.school_lifecycle_requests
     where school_id = v_school.school_id
       and status in ('scheduled','processing','failed')
  ) then
    raise exception 'An active school lifecycle request already exists';
  end if;

  insert into public.school_lifecycle_requests(
    school_id, request_type, requested_by, requested_by_email, reason,
    execute_at, next_attempt_at, school_snapshot
  ) values (
    v_school.school_id, 'school_reset', v_user, auth.jwt()->>'email', v_reason,
    now(), now(),
    jsonb_build_object(
      'school_name', v_school.school_name,
      'school_id', v_school.school_id,
      'admin_user_id', v_school.admin_user_id,
      'admin_email', v_school.admin_email,
      'role_user_ids', (
        select coalesce(jsonb_agg(distinct r.user_id), '[]'::jsonb)
          from public.school_user_roles r
         where r.school_id = v_school.school_id
           and r.user_id <> v_school.admin_user_id
      )
    )
  ) returning * into v_request;

  return jsonb_build_object(
    'ok', true,
    'request_id', v_request.id,
    'school_id', v_school.school_id,
    'status', v_request.status,
    'message', 'School reset is queued. Your School ID, school profile and Admin login will remain unchanged.'
  );
end;
$$;
revoke all on function public.school_request_reset(text) from public, anon;
grant execute on function public.school_request_reset(text) to authenticated;

-- Runs only from the service-role worker. The tenant and primary Admin are
-- deliberately excluded from the deletion set. Company billing, usage and audit
-- tables are also retained. FK dependants are removed child-first.
create or replace function public.cc_execute_school_reset(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.school_lifecycle_requests;
  v_school_id text;
  v_admin_id uuid;
  v_table text;
  v_child record;
  v_users uuid[];
  v_preserve text[] := array[
    'school_tenants','school_lifecycle_requests','company_school_lifecycle_archive',
    'school_user_roles','school_role_access_templates',
    'platform_audit_logs','platform_email_logs','platform_events','platform_notifications',
    'platform_payments','platform_requests','platform_security_events','platform_usage_daily',
    'platform_school_limits','platform_school_locations','platform_discounts',
    'custom_school_entitlements','plan_change_history','school_subscription_addons',
    'school_subscriptions','school_subscription_requests','subscription_billing_profiles',
    'subscription_events','subscription_invoices','subscription_negotiated_prices',
    'subscription_payment_attempts','subscription_refunds','storage_adjustments',
    'storage_bills','storage_month_charges','storage_price_rules','storage_school_state',
    'storage_data_usage','storage_file_ledger','storage_usage_daily','storage_activity',
    'sms_usage','school_usage','transport_month_charges','transport_subscriptions',
    'transport_usage_daily','software_install_events','software_installs',
    'software_version_schools'
  ];
begin
  if coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role',
    ''
  ) <> 'service_role' then
    raise exception 'service_role_required' using errcode='42501';
  end if;

  select * into r
    from public.school_lifecycle_requests
   where id = p_request_id
   for update;

  if r.id is null or r.request_type <> 'school_reset' then
    raise exception 'School reset request not found';
  end if;
  if r.status not in ('scheduled','processing','failed') or r.execute_at > now() then
    raise exception 'School reset request is not ready';
  end if;

  v_school_id := r.school_id;
  v_admin_id := nullif(r.school_snapshot->>'admin_user_id','')::uuid;

  if not exists (select 1 from public.school_tenants where school_id = v_school_id and admin_user_id = v_admin_id) then
    raise exception 'School tenant/Admin identity changed; reset was stopped for safety';
  end if;

  -- Read the immutable request snapshot so retries still know which staff
  -- Auth users remain to be removed after the operational role rows are gone.
  select coalesce(array_agg(distinct value::uuid), '{}'::uuid[])
    into v_users
    from jsonb_array_elements_text(coalesce(r.school_snapshot->'role_user_ids','[]'::jsonb)) as ids(value)
   where value <> ''
     and value::uuid <> v_admin_id;

  -- Remove staff role mappings but retain the primary Admin's role row.
  delete from public.school_user_roles
   where school_id = v_school_id
     and user_id <> v_admin_id;
  update public.school_user_roles
     set person_id = null, updated_at = now()
   where school_id = v_school_id
     and user_id = v_admin_id;

  create temporary table if not exists _school_reset_targets (
    table_name text primary key
  ) on commit drop;
  truncate table pg_temp._school_reset_targets;

  insert into pg_temp._school_reset_targets(table_name)
  select distinct c.table_name
    from information_schema.columns c
   where c.table_schema = 'public'
     and c.column_name = 'school_id'
     and c.data_type in ('text','character varying','character')
     and exists (
       select 1 from information_schema.tables t
        where t.table_schema = 'public'
          and t.table_name = c.table_name
          and t.table_type = 'BASE TABLE'
     )
     and not (c.table_name = any(v_preserve));

  loop
    -- Select a target table with no remaining target-table dependants.
    select t.table_name into v_table
      from pg_temp._school_reset_targets t
     where not exists (
       select 1
         from pg_constraint con
         join pg_class child on child.oid = con.conrelid
         join pg_namespace child_ns on child_ns.oid = child.relnamespace
         join pg_class parent on parent.oid = con.confrelid
         join pg_namespace parent_ns on parent_ns.oid = parent.relnamespace
         join pg_temp._school_reset_targets remaining_child on remaining_child.table_name = child.relname
        where con.contype = 'f'
          and child_ns.nspname = 'public'
          and parent_ns.nspname = 'public'
          and parent.relname = t.table_name
          and child.relname <> parent.relname
     )
     order by t.table_name
     limit 1;

    exit when v_table is null;

    -- Some legacy child tables have no school_id column of their own.
    -- Delete only rows linked by FK to this school's parent rows.
    for v_child in
      select child.relname as child_table,
             string_agg(
               format('c.%I = p.%I', child_att.attname, parent_att.attname),
               ' AND ' order by child_key.ord
             ) as join_sql
        from pg_constraint con
        join pg_class child on child.oid = con.conrelid
        join pg_namespace child_ns on child_ns.oid = child.relnamespace
        join pg_class parent on parent.oid = con.confrelid
        join pg_namespace parent_ns on parent_ns.oid = parent.relnamespace
        cross join lateral unnest(con.conkey) with ordinality child_key(attnum, ord)
        join lateral unnest(con.confkey) with ordinality parent_key(attnum, ord)
          on parent_key.ord = child_key.ord
        join pg_attribute child_att
          on child_att.attrelid = child.oid and child_att.attnum = child_key.attnum
        join pg_attribute parent_att
          on parent_att.attrelid = parent.oid and parent_att.attnum = parent_key.attnum
       where con.contype = 'f'
         and child_ns.nspname = 'public'
         and parent_ns.nspname = 'public'
         and parent.relname = v_table
         and child.relname <> parent.relname
         and not exists (
           select 1 from information_schema.columns c
            where c.table_schema = 'public'
              and c.table_name = child.relname
              and c.column_name = 'school_id'
         )
       group by child.relname, con.oid
    loop
      execute format(
        'delete from public.%I c using public.%I p where p.school_id = $1 and %s',
        v_child.child_table, v_table, v_child.join_sql
      ) using v_school_id;
    end loop;

    execute format('delete from public.%I where school_id = $1', v_table)
      using v_school_id;
    delete from pg_temp._school_reset_targets where table_name = v_table;
    v_table := null;
  end loop;

  if exists (select 1 from pg_temp._school_reset_targets) then
    raise exception 'Reset stopped: unresolved foreign-key dependency cycle in tables %',
      (select string_agg(table_name, ', ' order by table_name) from pg_temp._school_reset_targets);
  end if;

  -- Keep the Admin login. Return only staff accounts no longer linked to
  -- another school, a platform Admin, or a company workspace.
  if not exists (
    select 1 from public.platform_audit_logs
     where action = 'school.reset_by_school'
       and new_value->>'request_id' = p_request_id::text
  ) then
    insert into public.platform_audit_logs(
      admin_id, admin_email, action, target_type, target_id, school_id,
      new_value, reason, outcome
    ) values (
      r.requested_by, r.requested_by_email, 'school.reset_by_school',
      'school', v_school_id, v_school_id,
      jsonb_build_object('request_id', p_request_id, 'school_id_preserved', true, 'admin_login_preserved', true),
      r.reason, 'success'
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'school_id', v_school_id,
    'tenant_preserved', true,
    'admin_user_id', v_admin_id,
    'candidate_user_ids', coalesce((
      select jsonb_agg(u::text)
        from unnest(coalesce(v_users, '{}'::uuid[])) u
       where not exists (select 1 from public.school_tenants t where t.admin_user_id = u)
         and not exists (select 1 from public.school_user_roles s where s.user_id = u)
         and not exists (select 1 from public.platform_admins p where p.user_id = u)
         and not exists (select 1 from private.company_admin_members p where p.user_id = u)
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.cc_execute_school_reset(uuid) from public, anon, authenticated;
grant execute on function public.cc_execute_school_reset(uuid) to service_role;
