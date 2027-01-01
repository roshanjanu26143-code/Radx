-- Expose the audited company deletion queue to authorized Control Center users.
-- Execution remains disabled until the FK-safe deletion worker is installed and scheduled.
create or replace function public.cc_school_lifecycle_status(p_school_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.platform_admins;
  r public.school_lifecycle_requests;
begin
  v := private.platform_require('schools.read');
  if not exists (select 1 from public.school_tenants where school_id = p_school_id) then
    raise exception 'School not found';
  end if;
  select * into r
    from public.school_lifecycle_requests
   where school_id = p_school_id
     and request_type = 'company_delete'
   order by requested_at desc
   limit 1;
  if r.id is null then
    return jsonb_build_object('scheduled', false);
  end if;
  return jsonb_build_object(
    'scheduled', r.status = 'scheduled',
    'request_id', r.id,
    'status', r.status,
    'requested_at', r.requested_at,
    'execute_at', r.execute_at,
    'reason', r.reason,
    'requested_by_email', r.requested_by_email,
    'failure_detail', r.failure_detail,
    'worker_configured', false
  );
end;
$$;
revoke all on function public.cc_school_lifecycle_status(text) from public, anon;
grant execute on function public.cc_school_lifecycle_status(text) to authenticated;
