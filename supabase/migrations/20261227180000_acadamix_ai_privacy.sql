-- Acadamix AI data protection.
-- 1. RADX records whether a model provider may train on or review what we send.
--    Anything that cannot be cleaned of personal data first (scanned documents)
--    only goes to a model marked no_training. Unknown means may_train.
-- 2. Prepared AI actions hold personal details, so a person who has left the
--    school can no longer read the ones they made.
begin;

alter table public.ai_platform_models add column if not exists data_terms text not null default 'may_train';
alter table public.ai_platform_models drop constraint if exists ai_platform_models_data_terms_check;
alter table public.ai_platform_models add constraint ai_platform_models_data_terms_check check (data_terms in ('may_train','no_training'));
comment on column public.ai_platform_models.data_terms is
  'no_training only after RADX has checked the provider terms for the key in use. A Gemini key without billing is always may_train.';
update public.ai_platform_models set data_terms = 'no_training' where provider = 'anthropic';

drop policy if exists "Owner reads own AI action requests" on public.ai_action_requests;
create policy "Owner reads own AI action requests" on public.ai_action_requests for select to authenticated
  using (user_id = (select auth.uid()) and coalesce((private.ai_access(school_id,(select auth.uid()))->>'member')::boolean,false));

commit;
