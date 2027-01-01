-- School lifecycle requests: durable, audited 24-hour company deletion queue.
-- This migration intentionally does NOT delete tenant data. A separately configured,
-- service-role worker must process due requests after storage and FK-safe archival is implemented.
create table if not exists public.school_lifecycle_requests (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on delete restrict,
  request_type text not null check (request_type in ('company_delete')),
  status text not null default 'scheduled' check (status in ('scheduled','cancelled','completed','failed')),
  requested_by uuid not null references auth.users(id),
  requested_by_email text,
  reason text not null check (length(btrim(reason)) between 3 and 1000),
  requested_at timestamptz not null default now(),
  execute_at timestamptz not null,
  completed_at timestamptz,
  failure_detail text,
  school_snapshot jsonb not null default '{}'::jsonb
);
create index if not exists school_lifecycle_due_idx
  on public.school_lifecycle_requests(execute_at) where status = 'scheduled';
create index if not exists school_lifecycle_school_idx
  on public.school_lifecycle_requests(school_id, requested_at desc);
alter table public.school_lifecycle_requests enable row level security;
revoke all on public.school_lifecycle_requests from anon, authenticated;
grant select, insert, update, delete on public.school_lifecycle_requests to service_role;

create or replace function public.cc_school_lifecycle(p_school_id text, p_action text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.platform_admins; t public.school_tenants; r public.school_lifecycle_requests;
begin
 v := private.platform_require('schools.manage');
 select * into t from public.school_tenants where school_id = p_school_id for update;
 if t.school_id is null then raise exception 'School not found'; end if;
 if p_action = 'schedule_delete' then
   if length(btrim(coalesce(p_reason,''))) < 3 then raise exception 'A deletion reason is required'; end if;
   if exists(select 1 from public.school_lifecycle_requests where school_id=p_school_id and request_type='company_delete' and status='scheduled') then
     raise exception 'A company deletion is already scheduled for this school';
   end if;
   insert into public.school_lifecycle_requests(school_id,request_type,requested_by,requested_by_email,reason,execute_at,school_snapshot)
   values(p_school_id,'company_delete',v.user_id,v.email,btrim(p_reason),now()+interval '24 hours',
     jsonb_build_object('school_name',t.school_name,'school_id',t.school_id,'admin_email',t.admin_email,'plan_code',t.plan_code,'plan_status',t.plan_status))
   returning * into r;
   perform private.platform_audit(v,'school.delete_scheduled','school',p_school_id,p_school_id,null,
     jsonb_build_object('request_id',r.id,'execute_at',r.execute_at),btrim(p_reason));
 elsif p_action = 'cancel_delete' then
   update public.school_lifecycle_requests set status='cancelled'
    where school_id=p_school_id and request_type='company_delete' and status='scheduled'
    returning * into r;
   if r.id is null then raise exception 'No scheduled deletion can be cancelled'; end if;
   perform private.platform_audit(v,'school.delete_cancelled','school',p_school_id,p_school_id,
     jsonb_build_object('request_id',r.id),jsonb_build_object('status','cancelled'),coalesce(nullif(btrim(p_reason),''),'Cancellation requested'));
 else
   raise exception 'Unknown lifecycle action';
 end if;
 return jsonb_build_object('ok',true,'request_id',r.id,'status',r.status,'execute_at',r.execute_at,
   'worker_configured',false,'message','Deletion is queued. A server-side deletion worker must be configured before this request can execute.');
end; $$;
revoke all on function public.cc_school_lifecycle(text,text,text) from public, anon;
grant execute on function public.cc_school_lifecycle(text,text,text) to authenticated;
