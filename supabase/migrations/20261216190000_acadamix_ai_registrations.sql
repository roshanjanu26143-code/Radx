-- Acadamix AI: real registrations through the assistant (stage 4).
-- New capability "registrations": propose and, after the user confirms, create
-- students, teachers, staff, drivers and cleaners (and Admin-only student detail
-- updates). Records are written by the AI service with the USER's own JWT, so the
-- existing school_people RLS and allocate_school_person_id permission checks apply.
insert into public.ai_capability_catalog(code,label,description,required_pages,sort_order) values
 ('registrations','Registrations','Register new students, teachers, staff, drivers and cleaners after the user confirms a review card.',
  '{"Create Student","Create Teacher","Create Staff","Create Driver & Cleaner"}',14)
on conflict (code) do nothing;

alter table public.ai_action_requests drop constraint if exists ai_action_requests_action_type_check;
alter table public.ai_action_requests add constraint ai_action_requests_action_type_check
  check (action_type in ('draft_announcement','create_person','update_student'));
