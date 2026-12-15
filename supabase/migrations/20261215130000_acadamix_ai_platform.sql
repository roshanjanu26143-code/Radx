-- =====================================================================
-- Acadamix AI platform (multi-school, centrally operated by RADX)
--
-- * One central AI service (edge function `acadamix-ai`) serves every school.
-- * Every school-owned row carries school_id; child rows use composite
--   (id, school_id) foreign keys so a row can never point at another school.
-- * Browsers never write AI state directly: writes go through the RPCs below
--   (which re-check the caller) or through the edge function (service role).
-- * Live school data is NOT copied here. The AI reads it at question time
--   with the signed-in user's own token, so existing RLS stays authoritative.
-- =====================================================================

create extension if not exists vector with schema extensions;

-- ---------------------------------------------------------------------
-- Central (RADX) configuration — company admins only
-- ---------------------------------------------------------------------
create table public.ai_platform_settings (
  id boolean primary key default true check (id),
  service_enabled boolean not null default true,
  chat_effort text not null default 'low' check (chat_effort in ('low','medium','high')),
  max_output_tokens integer not null default 8000 check (max_output_tokens between 1000 and 64000),
  default_daily_request_limit integer not null default 300 check (default_daily_request_limit between 0 and 100000),
  default_monthly_token_limit bigint not null default 5000000 check (default_monthly_token_limit between 0 and 10000000000),
  per_user_minute_limit integer not null default 8 check (per_user_minute_limit between 1 and 120),
  max_document_bytes integer not null default 10485760 check (max_document_bytes between 102400 and 52428800),
  max_documents_per_school integer not null default 100 check (max_documents_per_school between 0 and 5000),
  usage_alert_percent integer not null default 80 check (usage_alert_percent between 1 and 100),
  data_processing_notice text not null default 'Questions, the school records needed to answer them and uploaded knowledge documents are processed by the AI model provider operated by RADX. Records are fetched only for the signed-in user''s permitted modules. Conversations are stored for this school only and deleted after the retention period set by the school Admin.',
  updated_by uuid,
  updated_at timestamptz not null default now()
);
insert into public.ai_platform_settings(id) values (true) on conflict do nothing;

create table public.ai_platform_models (
  id uuid primary key default gen_random_uuid(),
  purpose text not null check (purpose in ('chat','embedding')),
  provider text not null check (provider in ('anthropic','supabase')),
  model_id text not null check (model_id ~ '^[a-z0-9][a-z0-9._:/-]{1,80}$'),
  display_name text not null,
  priority integer not null default 100,
  is_enabled boolean not null default true,
  input_cost_per_mtok numeric(10,4) not null default 0 check (input_cost_per_mtok >= 0),
  output_cost_per_mtok numeric(10,4) not null default 0 check (output_cost_per_mtok >= 0),
  notes text,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  unique (purpose, provider, model_id)
);
-- Chat routing: the enabled chat model with the lowest priority number is used first;
-- the next enabled one is the fallback when the provider is overloaded or erroring.
insert into public.ai_platform_models(purpose,provider,model_id,display_name,priority,input_cost_per_mtok,output_cost_per_mtok,notes) values
 ('chat','anthropic','claude-opus-5-5','Claude Opus 5.5',10,4,20,'Primary: strongest reasoning and tool use.'),
 ('chat','anthropic','claude-sonnet-5-5','Claude Sonnet 5.5',20,2,10,'Fallback / lower cost option.'),
 ('chat','anthropic','claude-haiku-5-5','Claude Haiku 5.5',30,0.10,0.50,'Lowest cost; disabled by default.'),
 ('embedding','supabase','gte-small','gte-small (384-d, runs inside the AI service)',10,0,0,'No external provider; runs in the Supabase edge runtime.')
on conflict do nothing;
update public.ai_platform_models set is_enabled=false where model_id='claude-haiku-5-5';

create table public.ai_service_health (
  component text primary key check (component in ('llm','embeddings','database','documents')),
  status text not null check (status in ('operational','degraded','down','not_configured')),
  latency_ms integer,
  detail text,
  checked_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Capability catalogue. required_pages: the role must have at least one of
-- these app pages (existing Roles & Permissions) to use the capability.
-- Empty = available to any role the Admin allows.
-- ---------------------------------------------------------------------
create table public.ai_capability_catalog (
  code text primary key,
  label text not null,
  description text not null,
  required_pages text[] not null default '{}',
  sort_order integer not null
);
insert into public.ai_capability_catalog(code,label,description,required_pages,sort_order) values
 ('school_info','School information','School overview, dashboard figures and record counts.','{}',1),
 ('student_analytics','Student analytics','Search students and summarise admissions and incomplete records.','{Students,"Create Student","Parent Book"}',2),
 ('attendance','Attendance analysis','Daily, weekly, monthly and term attendance, repeated absences.','{"Attendance Reports",Attendance}',3),
 ('academic_performance','Academic performance','Student and class performance trends across exams.','{"Student Performance","Marks Entry"}',4),
 ('examination','Examination assistance','Exam schedules, marks, totals and pass/fail by the school''s pass marks.','{"Exam Schedule","Marks Entry","Student Performance"}',5),
 ('timetable','Timetable assistance','Subjects, teacher assignments, timetable and conflicts.','{Timetable,Subjects,Standards,"Teacher Allotment"}',6),
 ('people','Teachers and staff','Teacher and staff records and assignments.','{Teachers,Staff,"Driver & Cleaner","Teacher Allotment"}',7),
 ('fee_analysis','Fee analysis','Fee collection, pending fees and receipts.','{Finance,Fees,"Fees Structure","Pending Fees"}',8),
 ('transport','Transport information','Routes, buses, drivers and student route allocation.','{Routes,Buses,"Live tracking"}',9),
 ('seating','School design and seating','Rooms, capacity and exam seat allocation checks.','{"Seat Allotment","Exam Schedule"}',10),
 ('reports','Report generation','Combined school reports built from the modules above.','{}',11),
 ('documents','Document-based assistance','Answers from the school''s uploaded policies and handbooks.','{}',12),
 ('workflows','Authorized workflow assistance','Prepare drafts (for example a circular) that a person confirms.','{Announcements}',13);

-- ---------------------------------------------------------------------
-- Per-school configuration
-- ---------------------------------------------------------------------
create table public.ai_school_settings (
  school_id text primary key references public.school_tenants(school_id) on delete cascade,
  status text not null default 'inactive' check (status in ('inactive','active','paused','suspended')),
  setup_step integer not null default 1 check (setup_step between 1 and 7),
  terms_accepted_at timestamptz,
  terms_accepted_by uuid,
  activated_at timestamptz,
  activated_by uuid,
  deactivated_at timestamptz,
  retention_days integer not null default 180 check (retention_days between 7 and 1095),
  daily_request_limit integer check (daily_request_limit between 0 and 100000),     -- null = platform default (RADX only)
  monthly_token_limit bigint check (monthly_token_limit between 0 and 10000000000), -- null = platform default (RADX only)
  suspended_reason text,
  last_verified_at timestamptz,
  last_verification jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ai_active_requires_verification check (
    status <> 'active' or (terms_accepted_at is not null and last_verified_at is not null and coalesce((last_verification->>'ok')::boolean,false))
  )
);

create table public.ai_school_capabilities (
  school_id text not null references public.school_tenants(school_id) on delete cascade,
  capability text not null references public.ai_capability_catalog(code),
  enabled boolean not null default false,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (school_id, capability)
);

create table public.ai_role_permissions (
  school_id text not null references public.school_tenants(school_id) on delete cascade,
  role text not null check (role in ('Principal','Assistant Principal','Correspondent','Academic Director','Accountant-Staff','Cashier-Staff','Staff')),
  enabled boolean not null default false,
  capabilities text[] not null default '{}',
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (school_id, role)
);

create table public.ai_knowledge_sources (
  school_id text not null references public.school_tenants(school_id) on delete cascade,
  source_key text not null references public.ai_capability_catalog(code),
  status text not null check (status in ('connected','empty','error','disabled')),
  record_count integer,
  detail text,
  checked_at timestamptz not null default now(),
  primary key (school_id, source_key)
);

-- ---------------------------------------------------------------------
-- Conversations and memory (one school + one user + one conversation)
-- ---------------------------------------------------------------------
create table public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on delete cascade,
  user_id uuid not null,
  title text not null default 'New conversation' check (length(title) between 1 and 120),
  message_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  unique (id, school_id)
);
create index ai_conversations_owner_idx on public.ai_conversations(school_id, user_id, last_message_at desc);

create table public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  school_id text not null,
  conversation_id uuid not null,
  user_id uuid not null,
  role text not null check (role in ('user','assistant')),
  content text not null default '',
  -- Exact API message params for this turn (append-only replay keeps model reasoning valid).
  api_content jsonb not null default '[]'::jsonb,
  -- Sources, charts, action previews, tools used, model — shown in the UI.
  metadata jsonb not null default '{}'::jsonb,
  status text not null default 'complete' check (status in ('complete','stopped','error')),
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (conversation_id, school_id) references public.ai_conversations(id, school_id) on delete cascade
);
create index ai_messages_conversation_idx on public.ai_messages(conversation_id, created_at);
create index ai_messages_school_idx on public.ai_messages(school_id, created_at);
create index ai_messages_search_idx on public.ai_messages using gin (to_tsvector('english', content));

create table public.ai_conversation_summaries (
  conversation_id uuid primary key,
  school_id text not null,
  summary text not null,
  covers_until timestamptz not null,
  created_at timestamptz not null default now(),
  foreign key (conversation_id, school_id) references public.ai_conversations(id, school_id) on delete cascade
);

-- ---------------------------------------------------------------------
-- Knowledge documents (tenant-isolated RAG)
-- ---------------------------------------------------------------------
create table public.ai_documents (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on delete cascade,
  title text not null check (length(title) between 1 and 160),
  category text not null default 'other' check (category in ('policy','academic_guidelines','examination_rules','fee_policy','handbook','circular','administrative','other')),
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  storage_path text not null unique,
  content_sha256 text,
  status text not null default 'uploaded' check (status in ('uploaded','processing','indexed','failed')),
  error_message text,
  chunk_count integer not null default 0,
  char_count integer not null default 0,
  uploaded_by uuid,
  created_at timestamptz not null default now(),
  indexed_at timestamptz,
  unique (id, school_id),
  constraint ai_documents_path_in_school check (storage_path like school_id || '/%')
);
create index ai_documents_school_idx on public.ai_documents(school_id, created_at desc);

create table public.ai_document_chunks (
  id bigserial primary key,
  school_id text not null,
  document_id uuid not null,
  chunk_index integer not null,
  page_number integer,
  content text not null,
  embedding extensions.vector(384) not null,
  fts tsvector generated always as (to_tsvector('english', content)) stored,
  unique (document_id, chunk_index),
  foreign key (document_id, school_id) references public.ai_documents(id, school_id) on delete cascade
);
create index ai_document_chunks_school_idx on public.ai_document_chunks(school_id);
create index ai_document_chunks_fts_idx on public.ai_document_chunks using gin(fts);
create index ai_document_chunks_embedding_idx on public.ai_document_chunks using hnsw (embedding extensions.vector_cosine_ops);

-- ---------------------------------------------------------------------
-- Usage, actions, audit
-- ---------------------------------------------------------------------
create table public.ai_usage_logs (
  id bigserial primary key,
  school_id text not null references public.school_tenants(school_id) on delete cascade,
  user_id uuid,
  conversation_id uuid,
  request_kind text not null check (request_kind in ('chat','summary','embedding','document','verification')),
  provider text,
  model text,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cache_read_tokens integer not null default 0,
  tool_calls integer not null default 0,
  latency_ms integer,
  status text not null check (status in ('success','error','stopped','denied','rate_limited','quota_exceeded')),
  error_code text,
  estimated_cost_usd numeric(14,6) not null default 0,
  created_at timestamptz not null default now()
);
create index ai_usage_school_time_idx on public.ai_usage_logs(school_id, created_at desc);
create index ai_usage_user_time_idx on public.ai_usage_logs(user_id, created_at desc);

create table public.ai_action_requests (
  id uuid primary key default gen_random_uuid(),
  school_id text not null references public.school_tenants(school_id) on delete cascade,
  user_id uuid not null,
  conversation_id uuid,
  action_type text not null check (action_type in ('draft_announcement')),
  title text not null,
  params jsonb not null,
  preview jsonb not null,
  status text not null default 'pending' check (status in ('pending','executed','cancelled','failed','expired')),
  idempotency_key text not null unique,
  result jsonb,
  error_message text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 minutes',
  decided_at timestamptz,
  unique (id, school_id)
);
create index ai_action_requests_owner_idx on public.ai_action_requests(school_id, user_id, created_at desc);

create table public.ai_action_audit_logs (
  id bigserial primary key,
  school_id text not null,
  action_request_id uuid,
  user_id uuid,
  event text not null check (event in ('proposed','confirmed','executed','cancelled','failed','denied','expired')),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index ai_action_audit_school_idx on public.ai_action_audit_logs(school_id, created_at desc);

create or replace function private.ai_block_audit_changes()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'AI action audit records are append-only';
end; $$;
create trigger ai_action_audit_append_only before update or delete on public.ai_action_audit_logs
  for each row execute function private.ai_block_audit_changes();

-- ---------------------------------------------------------------------
-- Access helpers
-- ---------------------------------------------------------------------
-- Effective AI access of a user in a school. Used by RLS-safe RPCs and (as
-- ai_internal_access) by the AI service. Never trusts a client school id:
-- membership is re-derived from school_tenants / school_user_roles.
create or replace function private.ai_access(p_school_id text, p_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_is_admin boolean; v_role text; v_pages text[]; v_settings public.ai_school_settings;
  v_platform public.ai_platform_settings; v_caps text[]; v_role_caps text[]; v_role_enabled boolean;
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
  select coalesce(array_agg(c.capability order by c.capability), '{}') into v_caps
    from public.ai_school_capabilities c where c.school_id=p_school_id and c.enabled;

  if not v_is_admin then
    select rp.enabled, rp.capabilities into v_role_enabled, v_role_caps
      from public.ai_role_permissions rp where rp.school_id=p_school_id and rp.role=v_role;
    -- role capability must be enabled for the school, granted to the role,
    -- and backed by at least one of the role's existing app pages.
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
    'school_status', coalesce(v_settings.status,'inactive'),
    'service_enabled', coalesce(v_platform.service_enabled,false),
    'role_enabled', v_is_admin or coalesce(v_role_enabled,false),
    'capabilities', to_jsonb(v_caps),
    'retention_days', coalesce(v_settings.retention_days,180),
    'allowed', coalesce(v_platform.service_enabled,false) and coalesce(v_settings.status,'inactive')='active'
               and (v_is_admin or coalesce(v_role_enabled,false)) and cardinality(v_caps) > 0,
    'reason', case
      when not coalesce(v_platform.service_enabled,false) then 'service_disabled'
      when coalesce(v_settings.status,'inactive')='suspended' then 'school_suspended'
      when coalesce(v_settings.status,'inactive')<>'active' then 'school_not_activated'
      when not (v_is_admin or coalesce(v_role_enabled,false)) then 'role_not_permitted'
      when cardinality(v_caps)=0 then 'no_capabilities'
      else null end
  );
end; $$;

create or replace function private.ai_assert_school_admin(p_school_id text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not private.is_school_admin(p_school_id) then
    raise exception 'Only the school Admin can manage the AI Assistant' using errcode = '42501';
  end if;
end; $$;

create or replace function private.ai_assert_company_admin()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not private.is_company_admin() then
    raise exception 'Only RADX platform administrators can manage the central AI platform' using errcode = '42501';
  end if;
end; $$;

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.ai_platform_settings enable row level security;
alter table public.ai_platform_models enable row level security;
alter table public.ai_service_health enable row level security;
alter table public.ai_capability_catalog enable row level security;
alter table public.ai_school_settings enable row level security;
alter table public.ai_school_capabilities enable row level security;
alter table public.ai_role_permissions enable row level security;
alter table public.ai_knowledge_sources enable row level security;
alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;
alter table public.ai_conversation_summaries enable row level security;
alter table public.ai_documents enable row level security;
alter table public.ai_document_chunks enable row level security;
alter table public.ai_usage_logs enable row level security;
alter table public.ai_action_requests enable row level security;
alter table public.ai_action_audit_logs enable row level security;

revoke all on public.ai_platform_settings, public.ai_platform_models, public.ai_service_health, public.ai_capability_catalog,
  public.ai_school_settings, public.ai_school_capabilities, public.ai_role_permissions, public.ai_knowledge_sources,
  public.ai_conversations, public.ai_messages, public.ai_conversation_summaries, public.ai_documents, public.ai_document_chunks,
  public.ai_usage_logs, public.ai_action_requests, public.ai_action_audit_logs from anon, authenticated;

grant select on public.ai_capability_catalog, public.ai_service_health to authenticated;
grant select on public.ai_platform_settings, public.ai_platform_models to authenticated;
grant select on public.ai_school_settings, public.ai_school_capabilities, public.ai_role_permissions, public.ai_knowledge_sources,
  public.ai_documents, public.ai_usage_logs, public.ai_action_audit_logs to authenticated;
grant select, delete on public.ai_conversations to authenticated;
grant update (title) on public.ai_conversations to authenticated;
grant select on public.ai_messages, public.ai_action_requests to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

create policy "Signed-in users read the capability catalogue" on public.ai_capability_catalog for select to authenticated using (true);
create policy "Signed-in users read AI service health" on public.ai_service_health for select to authenticated using (true);
create policy "RADX admins read platform settings" on public.ai_platform_settings for select to authenticated using (private.is_company_admin());
create policy "RADX admins read platform models" on public.ai_platform_models for select to authenticated using (private.is_company_admin());

create policy "School admin reads AI settings" on public.ai_school_settings for select to authenticated
  using (private.is_school_admin(school_id) or private.is_company_admin());
create policy "School admin reads AI capabilities" on public.ai_school_capabilities for select to authenticated
  using (private.is_school_admin(school_id) or private.is_company_admin());
create policy "School admin reads AI role permissions" on public.ai_role_permissions for select to authenticated
  using (private.is_school_admin(school_id) or private.is_company_admin());
create policy "School admin reads AI knowledge sources" on public.ai_knowledge_sources for select to authenticated
  using (private.is_school_admin(school_id));
create policy "School admin reads AI documents" on public.ai_documents for select to authenticated
  using (private.is_school_admin(school_id));
create policy "School admin reads AI usage" on public.ai_usage_logs for select to authenticated
  using (private.is_school_admin(school_id) or private.is_company_admin());
create policy "School admin reads AI action audit" on public.ai_action_audit_logs for select to authenticated
  using (private.is_school_admin(school_id));

-- Conversations are private to their owner, and only while they still belong to the school.
create policy "Owner reads own AI conversations" on public.ai_conversations for select to authenticated
  using (user_id = (select auth.uid()) and coalesce((private.ai_access(school_id,(select auth.uid()))->>'member')::boolean,false));
create policy "Owner renames own AI conversations" on public.ai_conversations for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Owner deletes own AI conversations" on public.ai_conversations for delete to authenticated
  using (user_id = (select auth.uid()));
create policy "Owner reads own AI messages" on public.ai_messages for select to authenticated
  using (user_id = (select auth.uid()) and exists(select 1 from public.ai_conversations c where c.id=conversation_id and c.user_id=(select auth.uid())));
create policy "Owner reads own AI action requests" on public.ai_action_requests for select to authenticated
  using (user_id = (select auth.uid()));
-- ai_document_chunks, ai_conversation_summaries: service role only (no policy).

-- ---------------------------------------------------------------------
-- Storage: private bucket for knowledge documents, path {school_id}/{uuid}/{file}
-- ---------------------------------------------------------------------
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('ai-knowledge','ai-knowledge',false,10485760,
  array['application/pdf','text/plain','text/markdown','text/csv','application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update set public=false, file_size_limit=excluded.file_size_limit, allowed_mime_types=excluded.allowed_mime_types;

create policy "School admin uploads AI knowledge files" on storage.objects for insert to authenticated
  with check (bucket_id='ai-knowledge' and private.is_school_admin((storage.foldername(name))[1]));
create policy "School admin reads AI knowledge files" on storage.objects for select to authenticated
  using (bucket_id='ai-knowledge' and private.is_school_admin((storage.foldername(name))[1]));

-- ---------------------------------------------------------------------
-- School Admin RPCs
-- ---------------------------------------------------------------------
create or replace function public.ai_get_my_access(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  v := private.ai_access(p_school_id, (select auth.uid()));
  -- members see only their own effective access, never other roles' settings
  return v - 'pages';
end; $$;

create or replace function public.ai_get_school_setup(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_platform public.ai_platform_settings;
begin
  perform private.ai_assert_school_admin(p_school_id);
  select * into v_platform from public.ai_platform_settings where id;
  return jsonb_build_object(
    'settings', coalesce((select to_jsonb(s) - 'daily_request_limit' - 'monthly_token_limit' from public.ai_school_settings s where s.school_id=p_school_id),
                         jsonb_build_object('school_id',p_school_id,'status','inactive','setup_step',1,'retention_days',180)),
    'capabilities', (select coalesce(jsonb_agg(jsonb_build_object('code',cc.code,'label',cc.label,'description',cc.description,
                       'required_pages',cc.required_pages,'enabled',coalesce(c.enabled,false)) order by cc.sort_order),'[]')
                     from public.ai_capability_catalog cc left join public.ai_school_capabilities c on c.capability=cc.code and c.school_id=p_school_id),
    'roles', (select coalesce(jsonb_agg(jsonb_build_object('role',r.role,'enabled',coalesce(p.enabled,false),'capabilities',coalesce(p.capabilities,'{}'),
                       'pages', coalesce(t.allowed_pages,'{}'), 'users', (select count(*) from public.school_user_roles u where u.school_id=p_school_id and u.role=r.role and u.status='active'))
                       order by r.ord),'[]')
              from (values ('Principal',1),('Assistant Principal',2),('Correspondent',3),('Academic Director',4),('Accountant-Staff',5),('Cashier-Staff',6),('Staff',7)) r(role,ord)
              left join public.ai_role_permissions p on p.school_id=p_school_id and p.role=r.role
              left join public.school_role_access_templates t on t.school_id=p_school_id and t.role=r.role),
    'sources', (select coalesce(jsonb_agg(to_jsonb(k) - 'school_id' order by k.source_key),'[]') from public.ai_knowledge_sources k where k.school_id=p_school_id),
    'documents', jsonb_build_object(
        'count',(select count(*) from public.ai_documents d where d.school_id=p_school_id),
        'indexed',(select count(*) from public.ai_documents d where d.school_id=p_school_id and d.status='indexed'),
        'bytes',(select coalesce(sum(size_bytes),0) from public.ai_documents d where d.school_id=p_school_id),
        'max_documents', v_platform.max_documents_per_school, 'max_bytes', v_platform.max_document_bytes),
    'platform', jsonb_build_object('service_enabled', v_platform.service_enabled, 'notice', v_platform.data_processing_notice,
        'health', (select coalesce(jsonb_agg(to_jsonb(h) order by h.component),'[]') from public.ai_service_health h))
  );
end; $$;

create or replace function public.ai_save_school_setup(p_school_id text, p_capabilities text[], p_roles jsonb, p_retention_days integer, p_accept_terms boolean, p_setup_step integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_role jsonb; v_bad text; v_caps text[]; v_role_caps text[];
begin
  perform private.ai_assert_school_admin(p_school_id);
  v_caps := coalesce(p_capabilities,'{}');
  select c into v_bad from unnest(v_caps) c where c not in (select code from public.ai_capability_catalog) limit 1;
  if v_bad is not null then raise exception 'Unknown AI capability: %', v_bad using errcode='22023'; end if;
  if p_retention_days is not null and (p_retention_days < 7 or p_retention_days > 1095) then
    raise exception 'Conversation retention must be between 7 and 1095 days' using errcode='22023';
  end if;
  if p_roles is not null and jsonb_typeof(p_roles) <> 'array' then raise exception 'Invalid role list' using errcode='22023'; end if;

  insert into public.ai_school_settings(school_id) values (p_school_id) on conflict do nothing;
  if exists(select 1 from public.ai_school_settings where school_id=p_school_id and status='suspended') then
    raise exception 'AI access for this school is suspended by RADX. Contact support.' using errcode='42501';
  end if;
  update public.ai_school_settings set
    retention_days = coalesce(p_retention_days, retention_days),
    setup_step = greatest(setup_step, coalesce(p_setup_step, setup_step)),
    terms_accepted_at = case when p_accept_terms and terms_accepted_at is null then now() when p_accept_terms is false then null else terms_accepted_at end,
    terms_accepted_by = case when p_accept_terms and terms_accepted_at is null then (select auth.uid()) when p_accept_terms is false then null else terms_accepted_by end,
    status = case when p_accept_terms is false and status='active' then 'paused' else status end,
    updated_at = now()
  where school_id=p_school_id;

  insert into public.ai_school_capabilities(school_id,capability,enabled,updated_by,updated_at)
    select p_school_id, cc.code, cc.code = any(v_caps), (select auth.uid()), now() from public.ai_capability_catalog cc
  on conflict (school_id,capability) do update set enabled=excluded.enabled, updated_by=excluded.updated_by, updated_at=now();

  for v_role in select * from jsonb_array_elements(coalesce(p_roles,'[]'::jsonb)) loop
    v_role_caps := coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(v_role->'capabilities','[]')) x), '{}');
    select c into v_bad from unnest(v_role_caps) c where c not in (select code from public.ai_capability_catalog) limit 1;
    if v_bad is not null then raise exception 'Unknown AI capability: %', v_bad using errcode='22023'; end if;
    insert into public.ai_role_permissions(school_id,role,enabled,capabilities,updated_by,updated_at)
    values (p_school_id, v_role->>'role', coalesce((v_role->>'enabled')::boolean,false), v_role_caps, (select auth.uid()), now())
    on conflict (school_id,role) do update set enabled=excluded.enabled, capabilities=excluded.capabilities, updated_by=excluded.updated_by, updated_at=now();
  end loop;

  perform private.write_audit(p_school_id,'ai.setup_saved','AI Assistant','ai_settings',p_school_id,
    jsonb_build_object('capabilities',v_caps,'roles',coalesce(p_roles,'[]'::jsonb),'retention_days',p_retention_days));
  return public.ai_get_school_setup(p_school_id);
end; $$;

-- Activation requires a successful backend verification in the last 15 minutes
-- (written only by the AI service after it really reached the model, the
-- embedding runtime and the school's data).
create or replace function public.ai_set_school_status(p_school_id text, p_status text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.ai_school_settings;
begin
  perform private.ai_assert_school_admin(p_school_id);
  if p_status not in ('active','paused','inactive') then raise exception 'Invalid status' using errcode='22023'; end if;
  select * into v from public.ai_school_settings where school_id=p_school_id for update;
  if not found then raise exception 'Complete the AI setup first' using errcode='22023'; end if;
  if v.status='suspended' then raise exception 'AI access for this school is suspended by RADX. Contact support.' using errcode='42501'; end if;
  if p_status='active' then
    if v.terms_accepted_at is null then raise exception 'Accept the AI terms and privacy notice first' using errcode='22023'; end if;
    if v.last_verified_at is null or v.last_verified_at < now() - interval '15 minutes' or not coalesce((v.last_verification->>'ok')::boolean,false) then
      raise exception 'Run the connection check again before activating (the last successful check must be under 15 minutes old)' using errcode='22023';
    end if;
    if not exists(select 1 from public.ai_school_capabilities where school_id=p_school_id and enabled) then
      raise exception 'Enable at least one AI capability' using errcode='22023';
    end if;
  end if;
  update public.ai_school_settings set status=p_status,
    activated_at = case when p_status='active' then now() else activated_at end,
    activated_by = case when p_status='active' then (select auth.uid()) else activated_by end,
    deactivated_at = case when p_status<>'active' then now() else deactivated_at end,
    setup_step = case when p_status='active' then 7 else setup_step end,
    updated_at = now()
  where school_id=p_school_id;
  perform private.write_audit(p_school_id,'ai.status_'||p_status,'AI Assistant','ai_settings',p_school_id,'{}'::jsonb);
  return public.ai_get_school_setup(p_school_id);
end; $$;

create or replace function public.ai_get_school_usage(p_school_id text, p_days integer default 30)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_days integer := least(greatest(coalesce(p_days,30),1),365); v_platform public.ai_platform_settings; v_s public.ai_school_settings;
  v_month_start timestamptz := date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  v_day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
begin
  perform private.ai_assert_school_admin(p_school_id);
  select * into v_platform from public.ai_platform_settings where id;
  select * into v_s from public.ai_school_settings where school_id=p_school_id;
  return jsonb_build_object(
    'period_days', v_days,
    'totals', (select jsonb_build_object('requests',count(*) filter (where request_kind='chat'),
        'failed',count(*) filter (where request_kind='chat' and status not in ('success','stopped')),
        'input_tokens',coalesce(sum(input_tokens),0),'output_tokens',coalesce(sum(output_tokens),0),
        'avg_latency_ms',coalesce(round(avg(latency_ms) filter (where request_kind='chat' and status='success')),0),
        'active_users',count(distinct user_id))
      from public.ai_usage_logs where school_id=p_school_id and created_at >= now() - make_interval(days => v_days)),
    'daily', (select coalesce(jsonb_agg(jsonb_build_object('day',d,'requests',coalesce(r,0),'tokens',coalesce(t,0),'failed',coalesce(f,0)) order by d),'[]')
      from (select gs::date d from generate_series((now() at time zone 'Asia/Kolkata')::date - (v_days-1), (now() at time zone 'Asia/Kolkata')::date, interval '1 day') gs) days
      left join (select (created_at at time zone 'Asia/Kolkata')::date dd, count(*) filter (where request_kind='chat') r,
                        sum(input_tokens+output_tokens) t, count(*) filter (where request_kind='chat' and status not in ('success','stopped')) f
                 from public.ai_usage_logs where school_id=p_school_id and created_at >= now() - make_interval(days => v_days) group by 1) u on u.dd=days.d),
    'quota', jsonb_build_object(
      'daily_request_limit', coalesce(v_s.daily_request_limit, v_platform.default_daily_request_limit),
      'requests_today', (select count(*) from public.ai_usage_logs where school_id=p_school_id and request_kind='chat' and created_at >= v_day_start),
      'monthly_token_limit', coalesce(v_s.monthly_token_limit, v_platform.default_monthly_token_limit),
      'tokens_this_month', (select coalesce(sum(input_tokens+output_tokens),0) from public.ai_usage_logs where school_id=p_school_id and created_at >= v_month_start),
      'alert_percent', v_platform.usage_alert_percent),
    'recent', (select coalesce(jsonb_agg(x order by x.created_at desc),'[]') from (
        select u.created_at, u.request_kind, u.status, u.error_code, u.input_tokens+u.output_tokens tokens, u.latency_ms, u.tool_calls,
               coalesce(r.role, case when t.admin_user_id=u.user_id then 'Admin' end) as role
        from public.ai_usage_logs u
        left join public.school_user_roles r on r.school_id=u.school_id and r.user_id=u.user_id
        left join public.school_tenants t on t.school_id=u.school_id
        where u.school_id=p_school_id order by u.created_at desc limit 25) x),
    'documents', jsonb_build_object('count',(select count(*) from public.ai_documents where school_id=p_school_id),
        'bytes',(select coalesce(sum(size_bytes),0) from public.ai_documents where school_id=p_school_id),
        'chunks',(select coalesce(sum(chunk_count),0) from public.ai_documents where school_id=p_school_id),
        'failed',(select count(*) from public.ai_documents where school_id=p_school_id and status='failed')),
    'conversations', (select count(*) from public.ai_conversations where school_id=p_school_id)
  );
end; $$;

-- Search the signed-in user's own conversations (title + message text).
create or replace function public.ai_search_conversations(p_school_id text, p_query text)
returns setof public.ai_conversations language sql stable security definer set search_path = '' as $$
  select c.* from public.ai_conversations c
  where c.school_id=p_school_id and c.user_id=(select auth.uid())
    and coalesce((private.ai_access(p_school_id,(select auth.uid()))->>'member')::boolean,false)
    and (coalesce(btrim(p_query),'')=''
         or c.title ilike '%'||replace(replace(btrim(p_query),'%','\%'),'_','\_')||'%'
         or exists(select 1 from public.ai_messages m where m.conversation_id=c.id
                   and to_tsvector('english',m.content) @@ websearch_to_tsquery('english', left(p_query,200))))
  order by c.last_message_at desc limit 100;
$$;

-- ---------------------------------------------------------------------
-- RADX platform administration RPCs (company admins)
-- ---------------------------------------------------------------------
create or replace function public.ai_platform_is_admin()
returns boolean language sql stable security definer set search_path = '' as $$ select private.is_company_admin() $$;

create or replace function public.ai_platform_overview(p_days integer default 30)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_days integer := least(greatest(coalesce(p_days,30),1),365);
begin
  perform private.ai_assert_company_admin();
  return jsonb_build_object(
    'settings', (select to_jsonb(s) from public.ai_platform_settings s where id),
    'models', (select coalesce(jsonb_agg(to_jsonb(m) order by m.purpose, m.priority),'[]') from public.ai_platform_models m),
    'health', (select coalesce(jsonb_agg(to_jsonb(h) order by h.component),'[]') from public.ai_service_health h),
    'totals', (select jsonb_build_object('requests',count(*) filter (where request_kind='chat'),'failed',count(*) filter (where status not in ('success','stopped')),
        'input_tokens',coalesce(sum(input_tokens),0),'output_tokens',coalesce(sum(output_tokens),0),'cost_usd',coalesce(sum(estimated_cost_usd),0),
        'avg_latency_ms',coalesce(round(avg(latency_ms) filter (where status='success' and request_kind='chat')),0))
      from public.ai_usage_logs where created_at >= now() - make_interval(days => v_days)),
    'errors', (select coalesce(jsonb_agg(jsonb_build_object('error_code',error_code,'count',n) order by n desc),'[]') from (
        select coalesce(error_code,status) error_code, count(*) n from public.ai_usage_logs
        where status not in ('success','stopped') and created_at >= now() - make_interval(days => v_days) group by 1 order by 2 desc limit 15) e),
    'schools', (select coalesce(jsonb_agg(x order by x.requests desc nulls last, x.school_id),'[]') from (
        select t.school_id, t.school_name, coalesce(s.status,'inactive') status, s.activated_at, s.daily_request_limit, s.monthly_token_limit, s.suspended_reason,
               u.requests, u.tokens, u.cost_usd, u.failed,
               (select count(*) from public.ai_documents d where d.school_id=t.school_id) documents
        from public.school_tenants t
        left join public.ai_school_settings s on s.school_id=t.school_id
        left join (select school_id, count(*) filter (where request_kind='chat') requests, sum(input_tokens+output_tokens) tokens,
                          sum(estimated_cost_usd) cost_usd, count(*) filter (where status not in ('success','stopped')) failed
                   from public.ai_usage_logs where created_at >= now() - make_interval(days => v_days) group by school_id) u on u.school_id=t.school_id) x)
  );
end; $$;

create or replace function public.ai_platform_save_settings(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.ai_assert_company_admin();
  update public.ai_platform_settings set
    service_enabled = coalesce((p->>'service_enabled')::boolean, service_enabled),
    chat_effort = coalesce(p->>'chat_effort', chat_effort),
    max_output_tokens = coalesce((p->>'max_output_tokens')::integer, max_output_tokens),
    default_daily_request_limit = coalesce((p->>'default_daily_request_limit')::integer, default_daily_request_limit),
    default_monthly_token_limit = coalesce((p->>'default_monthly_token_limit')::bigint, default_monthly_token_limit),
    per_user_minute_limit = coalesce((p->>'per_user_minute_limit')::integer, per_user_minute_limit),
    max_document_bytes = coalesce((p->>'max_document_bytes')::integer, max_document_bytes),
    max_documents_per_school = coalesce((p->>'max_documents_per_school')::integer, max_documents_per_school),
    usage_alert_percent = coalesce((p->>'usage_alert_percent')::integer, usage_alert_percent),
    updated_by = (select auth.uid()), updated_at = now()
  where id;
  return public.ai_platform_overview(30);
end; $$;

create or replace function public.ai_platform_save_model(p_id uuid, p_is_enabled boolean, p_priority integer, p_input_cost numeric, p_output_cost numeric)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.ai_assert_company_admin();
  update public.ai_platform_models set is_enabled=coalesce(p_is_enabled,is_enabled), priority=coalesce(p_priority,priority),
    input_cost_per_mtok=coalesce(p_input_cost,input_cost_per_mtok), output_cost_per_mtok=coalesce(p_output_cost,output_cost_per_mtok),
    updated_by=(select auth.uid()), updated_at=now() where id=p_id;
  if not found then raise exception 'Model not found' using errcode='22023'; end if;
  if not exists(select 1 from public.ai_platform_models where purpose='chat' and is_enabled) then
    raise exception 'At least one chat model must stay enabled' using errcode='22023';
  end if;
  return public.ai_platform_overview(30);
end; $$;

create or replace function public.ai_platform_set_school_limits(p_school_id text, p_daily_request_limit integer, p_monthly_token_limit bigint, p_suspend boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.ai_assert_company_admin();
  insert into public.ai_school_settings(school_id) values (p_school_id) on conflict do nothing;
  update public.ai_school_settings set daily_request_limit=p_daily_request_limit, monthly_token_limit=p_monthly_token_limit,
    status = case when p_suspend then 'suspended' when status='suspended' then 'paused' else status end,
    suspended_reason = case when p_suspend then left(p_reason,300) else null end, updated_at=now()
  where school_id=p_school_id;
  perform private.write_audit(p_school_id, case when p_suspend then 'ai.suspended_by_radx' else 'ai.limits_changed_by_radx' end,'AI Assistant','ai_settings',p_school_id,
    jsonb_build_object('daily_request_limit',p_daily_request_limit,'monthly_token_limit',p_monthly_token_limit));
  return public.ai_platform_overview(30);
end; $$;

-- ---------------------------------------------------------------------
-- Internal RPCs for the AI service (service_role only)
-- ---------------------------------------------------------------------
create or replace function public.ai_internal_access(p_school_id text, p_user_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$ select private.ai_access(p_school_id, p_user_id) $$;

create or replace function public.ai_internal_check_quota(p_school_id text, p_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_platform public.ai_platform_settings; v_s public.ai_school_settings; v_today bigint; v_month bigint; v_minute bigint;
  v_month_start timestamptz := date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  v_day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
begin
  select * into v_platform from public.ai_platform_settings where id;
  select * into v_s from public.ai_school_settings where school_id=p_school_id;
  select count(*) into v_minute from public.ai_usage_logs where user_id=p_user_id and request_kind='chat' and created_at > now() - interval '1 minute';
  select count(*) into v_today from public.ai_usage_logs where school_id=p_school_id and request_kind='chat' and created_at >= v_day_start and status in ('success','stopped','error');
  select coalesce(sum(input_tokens+output_tokens),0) into v_month from public.ai_usage_logs where school_id=p_school_id and created_at >= v_month_start;
  return jsonb_build_object(
    'allowed', v_minute < v_platform.per_user_minute_limit
               and v_today < coalesce(v_s.daily_request_limit, v_platform.default_daily_request_limit)
               and v_month < coalesce(v_s.monthly_token_limit, v_platform.default_monthly_token_limit),
    'reason', case when v_minute >= v_platform.per_user_minute_limit then 'rate_limited'
                   when v_today >= coalesce(v_s.daily_request_limit, v_platform.default_daily_request_limit) then 'daily_limit'
                   when v_month >= coalesce(v_s.monthly_token_limit, v_platform.default_monthly_token_limit) then 'monthly_limit' end,
    'requests_today', v_today, 'tokens_this_month', v_month,
    'chat_effort', v_platform.chat_effort, 'max_output_tokens', v_platform.max_output_tokens,
    'max_document_bytes', v_platform.max_document_bytes, 'max_documents_per_school', v_platform.max_documents_per_school);
end; $$;

-- Hybrid (vector + full-text) retrieval, always filtered to one school and to indexed documents.
create or replace function public.ai_internal_match_chunks(p_school_id text, p_embedding extensions.vector(384), p_query text, p_limit integer default 6)
returns table(chunk_id bigint, document_id uuid, title text, category text, page_number integer, chunk_index integer, content text, score double precision)
language sql stable security definer set search_path = '' as $$
  with v as (
    select c.id, row_number() over (order by c.embedding operator(extensions.<=>) p_embedding) rk
    from public.ai_document_chunks c join public.ai_documents d on d.id=c.document_id and d.school_id=c.school_id
    where c.school_id=p_school_id and d.status='indexed'
    order by c.embedding operator(extensions.<=>) p_embedding limit 30
  ), f as (
    select c.id, row_number() over (order by ts_rank_cd(c.fts, q) desc) rk
    from public.ai_document_chunks c join public.ai_documents d on d.id=c.document_id and d.school_id=c.school_id,
         websearch_to_tsquery('english', left(coalesce(p_query,''),300)) q
    where c.school_id=p_school_id and d.status='indexed' and c.fts @@ q
    order by ts_rank_cd(c.fts, q) desc limit 30
  ), fused as (
    select id, sum(1.0/(60+rk)) score from (select id, rk from v union all select id, rk from f) u group by id
  )
  select c.id, c.document_id, d.title, d.category, c.page_number, c.chunk_index, c.content, fused.score
  from fused join public.ai_document_chunks c on c.id=fused.id join public.ai_documents d on d.id=c.document_id
  where c.school_id=p_school_id
  order by fused.score desc limit least(greatest(coalesce(p_limit,6),1),12);
$$;

-- Retention: delete conversations older than each school's retention period,
-- expire stale action requests, and trim usage logs older than 2 years.
create or replace function private.ai_apply_retention()
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.ai_conversations c using public.ai_school_settings s
   where s.school_id=c.school_id and c.last_message_at < now() - make_interval(days => s.retention_days);
  delete from public.ai_conversations c
   where not exists(select 1 from public.ai_school_settings s where s.school_id=c.school_id) and c.last_message_at < now() - interval '180 days';
  update public.ai_action_requests set status='expired', decided_at=now() where status='pending' and expires_at < now();
  delete from public.ai_usage_logs where created_at < now() - interval '730 days';
end; $$;

do $$ begin
  if exists(select 1 from pg_namespace where nspname='cron') then
    perform cron.unschedule('acadamix-ai-retention') where exists(select 1 from cron.job where jobname='acadamix-ai-retention');
    perform cron.schedule('acadamix-ai-retention','30 21 * * *','select private.ai_apply_retention()');
  end if;
end $$;

-- Function privileges
revoke all on function private.ai_access(text,uuid), private.ai_apply_retention() from public, anon, authenticated;
revoke all on function public.ai_internal_access(text,uuid), public.ai_internal_check_quota(text,uuid),
  public.ai_internal_match_chunks(text,extensions.vector,text,integer) from public, anon, authenticated;
grant execute on function public.ai_internal_access(text,uuid), public.ai_internal_check_quota(text,uuid),
  public.ai_internal_match_chunks(text,extensions.vector,text,integer) to service_role;
grant execute on function private.ai_access(text,uuid) to authenticated, service_role; -- used inside RLS policies
revoke all on function public.ai_get_my_access(text), public.ai_get_school_setup(text), public.ai_save_school_setup(text,text[],jsonb,integer,boolean,integer),
  public.ai_set_school_status(text,text), public.ai_get_school_usage(text,integer), public.ai_search_conversations(text,text),
  public.ai_platform_is_admin(), public.ai_platform_overview(integer), public.ai_platform_save_settings(jsonb),
  public.ai_platform_save_model(uuid,boolean,integer,numeric,numeric), public.ai_platform_set_school_limits(text,integer,bigint,boolean,text) from public, anon;
grant execute on function public.ai_get_my_access(text), public.ai_get_school_setup(text), public.ai_save_school_setup(text,text[],jsonb,integer,boolean,integer),
  public.ai_set_school_status(text,text), public.ai_get_school_usage(text,integer), public.ai_search_conversations(text,text),
  public.ai_platform_is_admin(), public.ai_platform_overview(integer), public.ai_platform_save_settings(jsonb),
  public.ai_platform_save_model(uuid,boolean,integer,numeric,numeric), public.ai_platform_set_school_limits(text,integer,bigint,boolean,text) to authenticated;

-- Settings pages stay Admin-only: 'AI Assistant Settings' can never be granted to a role.
create or replace function private.validate_school_role_pages()
returns trigger language plpgsql set search_path = '' as $$
begin
 if new.allowed_pages && array['Common Settings','Notifications','QR Attendance Passwords','Role Users','Audit Log','School Design',
     'School Profile','Common Setup','Users & Passwords','Data & Storage','Current Plan & Subscription','Settings','AI Assistant Settings']::text[] then
  raise exception 'Settings pages are restricted to the school Admin';
 end if;
 if coalesce(array_length(new.allowed_pages,1),0)>60 or exists(select 1 from unnest(new.allowed_pages) p where length(btrim(p))=0 or length(p)>60) then
  raise exception 'Invalid page access list';
 end if;
 return new;
end; $$;
