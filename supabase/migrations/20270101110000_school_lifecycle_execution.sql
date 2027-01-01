-- Complete the company-side deletion pipeline. This is forward-only: PR #88's
-- original migration is already merged and must not be edited.
alter table public.school_lifecycle_requests
  drop constraint if exists school_lifecycle_requests_school_id_fkey;
alter table public.school_lifecycle_requests
  drop constraint if exists school_lifecycle_requests_status_check;
alter table public.school_lifecycle_requests
  add constraint school_lifecycle_requests_status_check
  check (status in ('scheduled','processing','cancelled','completed','failed'));

alter table public.school_lifecycle_requests
  add column if not exists notice_email_id bigint,
  add column if not exists storage_deleted_at timestamptz,
  add column if not exists db_deleted_at timestamptz,
  add column if not exists auth_deleted_user_ids uuid[] not null default '{}',
  add column if not exists attempts integer not null default 0,
  add column if not exists next_attempt_at timestamptz not null default now(),
  add column if not exists processing_started_at timestamptz,
  add column if not exists last_error text;

create index if not exists school_lifecycle_retry_idx
  on public.school_lifecycle_requests(next_attempt_at)
  where status in ('scheduled','failed');

create table if not exists public.company_school_lifecycle_archive (
  id bigserial primary key,
  request_id uuid not null,
  school_id text not null,
  source_table text not null,
  source_record_id text,
  row_data jsonb not null,
  archived_at timestamptz not null default now()
);
create index if not exists company_school_lifecycle_archive_school_idx
  on public.company_school_lifecycle_archive(school_id, archived_at desc);
alter table public.company_school_lifecycle_archive enable row level security;
revoke all on public.company_school_lifecycle_archive from public, anon, authenticated;
grant select, insert, update, delete on public.company_school_lifecycle_archive to service_role;
grant usage, select on sequence public.company_school_lifecycle_archive_id_seq to service_role;

-- Queue the export notice at the same time as the 24-hour deletion request.
create or replace function public.cc_school_lifecycle(p_school_id text, p_action text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v public.platform_admins;
  t public.school_tenants;
  r public.school_lifecycle_requests;
  v_email_id bigint;
  v_reason text;
begin
  v := private.platform_require('schools.manage');
  v_reason := private.platform_need_reason(p_reason);
  select * into t from public.school_tenants where school_id = p_school_id for update;
  if t.school_id is null then raise exception 'School not found'; end if;

  if p_action = 'schedule_delete' then
    if exists(select 1 from public.school_lifecycle_requests where school_id=p_school_id and request_type='company_delete' and status in ('scheduled','processing','failed')) then
      raise exception 'A company deletion is already scheduled for this school';
    end if;
    insert into public.school_lifecycle_requests(
      school_id,request_type,requested_by,requested_by_email,reason,execute_at,school_snapshot,next_attempt_at
    ) values (
      p_school_id,'company_delete',v.user_id,v.email,v_reason,now()+interval '24 hours',
      jsonb_build_object(
        'school_name',t.school_name,'school_id',t.school_id,'admin_email',t.admin_email,
        'admin_user_id',t.admin_user_id,
        'role_user_ids',(select coalesce(jsonb_agg(distinct r.user_id),'[]'::jsonb) from public.school_user_roles r where r.school_id=t.school_id),
        'plan_code',t.plan_code,'plan_status',t.plan_status
      ), now()+interval '24 hours'
    ) returning * into r;

    insert into public.platform_email_logs(
      school_id,category,template_code,recipient,subject,body_text,status,next_attempt_at,dedupe_key
    ) values (
      p_school_id,'account','school_deletion_export_notice',t.admin_email,
      'Action required: export your Acadamix school data',
      format(
        'Hello %s,\n\nRADX has scheduled deletion of school %s (%s). The scheduled deletion date is %s UTC.\n\nPlease sign in to Acadamix and export/download your school data before this deadline. After the deadline, school operational data and school files will be permanently deleted. Financial and company audit records may be retained as required for accounting and audit purposes.\n\nIf this request is unexpected, contact RADX support immediately.\n\nReason: %s\n\nRADX',
        t.school_name,t.school_name,t.school_id,to_char(r.execute_at at time zone 'UTC','YYYY-MM-DD HH24:MI'),v_reason
      ),'queued',now(),'school-delete-notice:'||r.id::text
    ) returning id into v_email_id;
    update public.school_lifecycle_requests set notice_email_id=v_email_id where id=r.id;
    perform private.platform_audit(v,'school.delete_scheduled','school',p_school_id,p_school_id,null,
      jsonb_build_object('request_id',r.id,'execute_at',r.execute_at,'notice_email_id',v_email_id),v_reason);
    return jsonb_build_object('ok',true,'request_id',r.id,'status','scheduled','execute_at',r.execute_at,'notice_email_id',v_email_id,'worker_configured',true);

  elsif p_action = 'cancel_delete' then
    update public.school_lifecycle_requests set status='cancelled',last_error=null
     where school_id=p_school_id and request_type='company_delete' and status='scheduled'
     returning * into r;
    if r.id is null then raise exception 'No scheduled deletion can be cancelled'; end if;
    if r.notice_email_id is not null then
      update public.platform_email_logs set status='skipped',error='School deletion was cancelled',updated_at=now()
       where id=r.notice_email_id and status='queued';
    end if;
    perform private.platform_audit(v,'school.delete_cancelled','school',p_school_id,p_school_id,
      jsonb_build_object('request_id',r.id),jsonb_build_object('status','cancelled'),v_reason);
    return jsonb_build_object('ok',true,'request_id',r.id,'status','cancelled');
  else
    raise exception 'Unknown lifecycle action';
  end if;
end;
$$;
revoke all on function public.cc_school_lifecycle(text,text,text) from public, anon;
grant execute on function public.cc_school_lifecycle(text,text,text) to authenticated;

-- School Admin may request immediate deletion of their own school only.
-- requested_by is intentionally not an Auth FK so the initiating Admin account can be removed.
alter table public.school_lifecycle_requests
  drop constraint if exists school_lifecycle_requests_request_type_check,
  drop constraint if exists school_lifecycle_requests_requested_by_fkey;
alter table public.school_lifecycle_requests
  add constraint school_lifecycle_requests_request_type_check
  check (request_type in ('company_delete','school_delete'));

create or replace function public.school_request_delete(p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $
declare
  v_user uuid := auth.uid();
  v_school public.school_tenants;
  v_request public.school_lifecycle_requests;
  v_reason text := btrim(coalesce(p_reason,''));
begin
  if v_user is null then raise exception 'Sign in as this school Admin first' using errcode='42501'; end if;
  if length(v_reason) < 5 or length(v_reason) > 1000 then raise exception 'Enter a reason between 5 and 1000 characters'; end if;
  select * into v_school from public.school_tenants where admin_user_id=v_user for update;
  if v_school.school_id is null then raise exception 'Only the registered school Admin can delete this school' using errcode='42501'; end if;
  if exists(select 1 from public.school_lifecycle_requests where school_id=v_school.school_id and status in ('scheduled','processing','failed')) then
    raise exception 'An active deletion request already exists';
  end if;
  insert into public.school_lifecycle_requests(
    school_id,request_type,requested_by,requested_by_email,reason,execute_at,next_attempt_at,school_snapshot
  ) values (
    v_school.school_id,'school_delete',v_user,auth.jwt()->>'email',v_reason,now(),now(),
    jsonb_build_object(
      'school_name',v_school.school_name,'school_id',v_school.school_id,'admin_email',v_school.admin_email,
      'admin_user_id',v_school.admin_user_id,
      'role_user_ids',(select coalesce(jsonb_agg(distinct r.user_id),'[]'::jsonb) from public.school_user_roles r where r.school_id=v_school.school_id),
      'plan_code',v_school.plan_code,'plan_status',v_school.plan_status
    )
  ) returning * into v_request;
  return jsonb_build_object('ok',true,'request_id',v_request.id,'school_id',v_school.school_id,'status',v_request.status,'message','Deletion is queued. This school and its school login accounts will be removed by the secure worker.');
end;
$;
revoke all on function public.school_request_delete(text) from public, anon;
grant execute on function public.school_request_delete(text) to authenticated;

-- Service-role-only transactional database phase. Billing evidence is archived
-- before removal; platform payment rows themselves are preserved and detached.
create or replace function public.cc_execute_school_deletion(p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.school_lifecycle_requests;
  v_school_id text;
  v_users uuid[];
  v_table text;
  v_tables text[] := array[
    'custom_school_entitlements','plan_change_history','school_subscription_addons',
    'school_subscriptions','storage_bills','subscription_billing_profiles',
    'subscription_events','subscription_invoices','subscription_negotiated_prices','storage_adjustments','storage_month_charges',
    'subscription_payment_attempts','subscription_refunds','platform_discounts'
  ];
begin
  if coalesce(nullif(current_setting('request.jwt.claim.role',true),''), (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role'), '') <> 'service_role' then
    raise exception 'service_role_required' using errcode='42501';
  end if;
  select * into r from public.school_lifecycle_requests where id=p_request_id for update;
  if r.id is null or r.request_type not in ('company_delete','school_delete') then raise exception 'Deletion request not found'; end if;
  if r.status not in ('scheduled','processing','failed') then raise exception 'Deletion request is not active'; end if;
  if r.execute_at > now() then raise exception 'Deletion deadline has not arrived'; end if;
  if r.request_type='company_delete' and (r.notice_email_id is null or not exists(
    select 1 from public.platform_email_logs where id=r.notice_email_id and status in ('sent','delivered')
  )) then raise exception 'Export notification has not been sent successfully'; end if;

  v_school_id := r.school_id;
  v_users := array(
    select distinct x::uuid from (
      select r.school_snapshot->>'admin_user_id' as x
      union all
      select jsonb_array_elements_text(coalesce(r.school_snapshot->'role_user_ids','[]'::jsonb))
    ) u where x is not null and x <> ''
  );

  if exists(select 1 from public.school_tenants where school_id=v_school_id) then
    -- Archive every direct RESTRICT dependency before deleting operational rows.
    foreach v_table in array v_tables loop
      execute format(
        'insert into public.company_school_lifecycle_archive(request_id,school_id,source_table,source_record_id,row_data)
         select $1,$2,%L,coalesce(to_jsonb(x)->>''id'',to_jsonb(x)->>''school_id''),to_jsonb(x)
           from public.%I x where x.school_id=$2',
        v_table,v_table
      ) using p_request_id,v_school_id;
    end loop;

    delete from public.subscription_refunds where school_id=v_school_id;
    delete from public.storage_month_charges where school_id=v_school_id;
    delete from public.storage_adjustments where school_id=v_school_id;
    update public.platform_payments p set storage_bill_id=null
      where p.storage_bill_id in (select id from public.storage_bills where school_id=v_school_id);
    delete from public.storage_bills where school_id=v_school_id;
    update public.subscription_invoices set original_invoice_id=null where school_id=v_school_id;
    delete from public.subscription_invoices where school_id=v_school_id;
    update public.platform_payments p set attempt_id=null
      where p.attempt_id in (select id from public.subscription_payment_attempts where school_id=v_school_id);
    update public.school_subscriptions set next_attempt_id=null where school_id=v_school_id;
    delete from public.school_subscription_addons where school_id=v_school_id;
    delete from public.school_subscriptions where school_id=v_school_id;
    delete from public.subscription_billing_profiles where school_id=v_school_id;
    delete from public.subscription_events where school_id=v_school_id;
    delete from public.subscription_negotiated_prices where school_id=v_school_id;
    delete from public.subscription_payment_attempts where school_id=v_school_id;
    delete from public.plan_change_history where school_id=v_school_id;
    delete from public.custom_school_entitlements where school_id=v_school_id;
    delete from public.platform_discounts where school_id=v_school_id;

    delete from public.school_tenants where school_id=v_school_id;
    update public.school_lifecycle_requests set db_deleted_at=coalesce(db_deleted_at,now()) where id=p_request_id;
    insert into public.platform_audit_logs(
      admin_id,admin_email,action,target_type,target_id,school_id,new_value,reason,outcome
    ) values (
      r.requested_by,r.requested_by_email,
      case when r.request_type='company_delete' then 'school.deleted_by_company' else 'school.deleted_by_school' end,
      'school',v_school_id,v_school_id,
      jsonb_build_object('request_id',p_request_id,'request_type',r.request_type,'financial_rows_archived',(
        select count(*) from public.company_school_lifecycle_archive where request_id=p_request_id
      )),
      r.reason,'success'
    );
  end if;

  -- Only return users no longer associated with any school or platform admin.
  return jsonb_build_object(
    'ok',true,
    'school_id',v_school_id,
    'db_deleted',true,
    'candidate_user_ids',coalesce((
      select jsonb_agg(u::text) from unnest(coalesce(v_users,'{}'::uuid[])) u
      where not exists(select 1 from public.school_tenants t where t.admin_user_id=u)
        and not exists(select 1 from public.school_user_roles s where s.user_id=u)
        and not exists(select 1 from public.platform_admins p where p.user_id=u)
        and not exists(select 1 from private.company_admin_members p where p.user_id=u)
    ),'[]'::jsonb)
  );
end;
$$;
revoke all on function public.cc_execute_school_deletion(uuid) from public, anon, authenticated;
grant execute on function public.cc_execute_school_deletion(uuid) to service_role;

create or replace function public.cc_verify_lifecycle_cron(p_secret text)
returns boolean language sql stable security definer set search_path = '' as $
  select coalesce(p_secret,'') <> ''
     and p_secret = (select decrypted_secret from vault.decrypted_secrets where name='radx_lifecycle_cron_secret');
$;
revoke all on function public.cc_verify_lifecycle_cron(text) from public, anon, authenticated;
grant execute on function public.cc_verify_lifecycle_cron(text) to service_role;

-- Dedicated worker secret and five-minute schedule. The worker is deployed from
-- supabase/functions/school-lifecycle-worker before this job can execute.
do $$ begin
  if not exists(select 1 from vault.decrypted_secrets where name='radx_lifecycle_cron_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'radx_lifecycle_cron_secret','Secret for the school lifecycle deletion worker cron');
  end if;
end $$;
select cron.unschedule(jobid) from cron.job where jobname='radx-school-lifecycle-worker';
select cron.schedule('radx-school-lifecycle-worker','*/5 * * * *',
  $job$
  select net.http_post(
    url := 'https://rofbsjdsxqwbccnoyvyp.supabase.co/functions/v1/school-lifecycle-worker',
    headers := jsonb_build_object('Content-Type','application/json','x-radx-lifecycle-secret',
      (select decrypted_secret from vault.decrypted_secrets where name='radx_lifecycle_cron_secret')),
    body := '{"source":"cron"}'::jsonb,
    timeout_milliseconds := 55000
  );
  $job$
);
