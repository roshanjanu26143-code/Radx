-- Which ready-made voice speaks Tamil and Telugu in the parent portal: the school chooses for all its parents. Safe to run again.
begin;
alter table public.transport_settings add column if not exists voice text not null default 'female' check (voice in ('female','male'));
select private.swap_in_function('public.transport_announcements(text)', '''off'', to_jsonb(cfg.announce_off),', '''off'', to_jsonb(cfg.announce_off), ''voice'', cfg.voice,');
select private.swap_in_function('public.transport_save_announcements(text,jsonb)', ' foreach l in array array[''en'',''ta'',''te''] loop', ' if p ? ''voice'' then
  if coalesce(p->>''voice'' in (''female'',''male''), false) is false then raise exception ''Choose the female or the male voice''; end if;
  update public.transport_settings set voice = p->>''voice'', updated_at = now() where school_id = p_school_id and voice <> p->>''voice'';
 end if;
 foreach l in array array[''en'',''ta'',''te''] loop');
select private.swap_in_function('public.transport_api_portal_said(text,text)', '''language'', p.language,', '''language'', p.language, ''voice'', coalesce((select c.voice from public.transport_settings c where c.school_id = p.school_id), ''female''),');
commit;
