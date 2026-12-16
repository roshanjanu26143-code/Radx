-- Acadamix AI: simple mode (requested by Stark, 2026-12-16).
-- The AI Assistant is ON by default for every school: no setup wizard, no
-- terms step and no connection check before staff can chat. What still blocks:
--   * RADX turned the whole service off (ai_platform_settings.service_enabled)
--   * RADX suspended the school (status 'suspended')
--   * the school Admin turned it off (status 'paused')
--   * the user is not an active member of the school (unchanged)
-- Teacher stays excluded (it is not one of the AI member roles), and each
-- capability still needs one of the user's own app pages, so data access is
-- unchanged: tools still read with the user's own JWT and school filter.
-- Schools that already saved capabilities / role settings keep them.

alter table public.ai_school_settings drop constraint if exists ai_active_requires_verification;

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
      v_role_enabled := v_role in ('Principal','Assistant Principal','Correspondent','Academic Director','Accountant-Staff','Cashier-Staff','Staff');
      v_role_caps := v_caps;
    end if;
    select coalesce(array_agg(cc.code order by cc.code), '{}') into v_caps
      from public.ai_capability_catalog cc
     where cc.code = any(v_caps)
       and cc.code = any(coalesce(v_role_caps,'{}'))
       and (cardinality(cc.required_pages)=0 or cc.required_pages && coalesce(v_pages,'{}'));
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

-- Admin on/off switch. No terms or connection check any more.
create or replace function public.ai_set_school_status(p_school_id text, p_status text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_cur text;
begin
  perform private.ai_assert_school_admin(p_school_id);
  if p_status not in ('active','paused','inactive') then raise exception 'Invalid status' using errcode='22023'; end if;
  if p_status = 'inactive' then p_status := 'paused'; end if;
  select status into v_cur from public.ai_school_settings where school_id=p_school_id for update;
  if v_cur='suspended' then raise exception 'AI access for this school is suspended by RADX. Contact support.' using errcode='42501'; end if;
  insert into public.ai_school_settings(school_id, status, setup_step, activated_at, activated_by, deactivated_at)
  values (p_school_id, p_status, 7,
          case when p_status='active' then now() end,
          case when p_status='active' then (select auth.uid()) end,
          case when p_status='paused' then now() end)
  on conflict (school_id) do update set status=excluded.status,
    activated_at = case when excluded.status='active' then now() else public.ai_school_settings.activated_at end,
    activated_by = case when excluded.status='active' then (select auth.uid()) else public.ai_school_settings.activated_by end,
    deactivated_at = case when excluded.status='paused' then now() else public.ai_school_settings.deactivated_at end,
    setup_step = 7, updated_at = now();
  perform private.write_audit(p_school_id,'ai.status_'||p_status,'AI Assistant','ai_settings',p_school_id,'{}'::jsonb);
  return public.ai_get_school_setup(p_school_id);
end; $$;
