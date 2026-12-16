-- Acadamix AI: Teacher access (requested in the 16 Dec 2026 spec: "TEACHER: Assigned
-- classes, students, timetable and attendance").
-- Teachers now get the AI by default, limited to classroom capabilities
-- (school info, attendance, students, performance, exams, timetable, documents).
-- No finance, people, transport, seating, reports, registrations or workflows.
-- Each capability still needs one of the teacher's own app pages, and every AI
-- data read runs with the teacher's JWT, so existing RLS limits rows to the
-- teacher's assigned classes and own attendance sessions.

create or replace function private.ai_access(p_school_id text, p_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_is_admin boolean; v_role text; v_pages text[]; v_settings public.ai_school_settings;
  v_platform public.ai_platform_settings; v_caps text[]; v_role_caps text[]; v_role_enabled boolean;
  v_status text; v_on boolean; v_has_role_row boolean;
begin
  if p_user_id is null or p_school_id is null then
    return jsonb_build_object('member',false,'allowed',false,'reason','not_signed_in');
  end if;
  select exists(select 1 from public.school_tenants t where t.school_id=p_school_id and t.admin_user_id=p_user_id) into v_is_admin;
  if not v_is_admin then
    select r.role, r.allowed_pages into v_role, v_pages from public.school_user_roles r
     where r.school_id=p_school_id and r.user_id=p_user_id and r.status='active' limit 1;
    if v_role is null then
      return jsonb_build_object('member',false,'allowed',false,'reason','not_a_member');
    end if;
  else
    v_role := 'Admin';
  end if;

  select * into v_platform from public.ai_platform_settings where id;
  select * into v_settings from public.ai_school_settings where school_id=p_school_id;
  v_status := coalesce(v_settings.status,'inactive');
  -- 'inactive' (never touched) counts as ON; only paused/suspended are off.
  v_on := v_status in ('active','inactive');

  if exists(select 1 from public.ai_school_capabilities c where c.school_id=p_school_id) then
    select coalesce(array_agg(c.capability order by c.capability), '{}') into v_caps
      from public.ai_school_capabilities c where c.school_id=p_school_id and c.enabled;
  else
    select coalesce(array_agg(cc.code order by cc.code), '{}') into v_caps from public.ai_capability_catalog cc;
  end if;

  if not v_is_admin then
    select true, rp.enabled, rp.capabilities into v_has_role_row, v_role_enabled, v_role_caps
      from public.ai_role_permissions rp where rp.school_id=p_school_id and rp.role=v_role;
    if not coalesce(v_has_role_row,false) then
      -- no saved role setting: AI member roles get it by default, Teacher does not
      v_role_enabled := v_role in ('Principal','Assistant Principal','Correspondent','Academic Director','Accountant-Staff','Cashier-Staff','Staff','Teacher');
      v_role_caps := v_caps;
    end if;
    select coalesce(array_agg(cc.code order by cc.code), '{}') into v_caps
      from public.ai_capability_catalog cc
     where cc.code = any(v_caps)
       and cc.code = any(coalesce(v_role_caps,'{}'))
       and (cardinality(cc.required_pages)=0 or cc.required_pages && coalesce(v_pages,'{}'))
       -- Teachers: classroom modules only. Their data is further limited by RLS to
       -- the classes assigned to them, because every AI read uses their own JWT.
       and (v_role <> 'Teacher' or cc.code in ('school_info','attendance','student_analytics','academic_performance','examination','timetable','documents'));
  end if;

  return jsonb_build_object(
    'member', true,
    'is_admin', v_is_admin,
    'role', v_role,
    'pages', to_jsonb(coalesce(v_pages,'{}'::text[])),
    'school_status', case when v_on then 'active' else v_status end,
    'service_enabled', coalesce(v_platform.service_enabled,false),
    'role_enabled', v_is_admin or coalesce(v_role_enabled,false),
    'capabilities', to_jsonb(v_caps),
    'retention_days', coalesce(v_settings.retention_days,180),
    'allowed', coalesce(v_platform.service_enabled,false) and v_on
               and (v_is_admin or coalesce(v_role_enabled,false)) and cardinality(v_caps) > 0,
    'reason', case
      when not coalesce(v_platform.service_enabled,false) then 'service_disabled'
      when v_status='suspended' then 'school_suspended'
      when not v_on then 'school_not_activated'
      when not (v_is_admin or coalesce(v_role_enabled,false)) then 'role_not_permitted'
      when cardinality(v_caps)=0 then 'no_capabilities'
      else null end
  );
end; $$;

