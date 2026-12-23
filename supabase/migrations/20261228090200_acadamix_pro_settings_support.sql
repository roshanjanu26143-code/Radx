-- Acadamix Pro upgrade, part 3: locked school information, address change requests,
-- support tickets for every user, GPS device errors, AI data terms in the Control Center.
begin;

-- ---------------------------------------------------------------------
-- School information is locked once registered
-- ---------------------------------------------------------------------
alter table public.school_tenants add column if not exists contact_phone text;
alter table public.school_tenants drop constraint if exists school_tenants_contact_phone_check;
alter table public.school_tenants add constraint school_tenants_contact_phone_check check (contact_phone is null or contact_phone ~ '^\+?[0-9][0-9 -]{6,18}[0-9]$');

create or replace function private.guard_school_tenant_identity()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if new.school_id is distinct from old.school_id then raise exception 'School ID is permanent and cannot be changed'; end if;
 if new.registration_number is distinct from old.registration_number and old.registration_number is not null
    and coalesce(current_setting('acadamix.registration_change_approved', true),'') <> 'on' then
  raise exception 'Registration number can only be changed through an approved modification request';
 end if;
 -- The first save of the address completes the registration. After that only an approved request changes it.
 if old.address_line_1 is not null and coalesce(current_setting('acadamix.address_change_approved', true),'') <> 'on' then
  if (new.address_line_1, new.address_line_2, new.city_town, new.state, new.pincode) is distinct from (old.address_line_1, old.address_line_2, old.city_town, old.state, old.pincode) then
   raise exception 'The registered address can only be changed through an approved address change request';
  end if;
  if new.school_name is distinct from old.school_name or (old.school_started_year is not null and new.school_started_year is distinct from old.school_started_year) then
   raise exception 'Registered school information is locked. Ask RADX Support to correct it';
  end if;
 end if;
 return new;
end; $$;

create or replace function public.update_school_contact_phone(p_school_id text, p_phone text)
returns void language plpgsql security definer set search_path = '' as $$
declare v text := nullif(btrim(coalesce(p_phone,'')),'');
begin
 if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can change the contact number' using errcode = '42501'; end if;
 if v is not null and v !~ '^\+?[0-9][0-9 -]{6,18}[0-9]$' then raise exception 'Enter a valid contact number'; end if;
 update public.school_tenants set contact_phone = v where school_id = p_school_id;
 perform private.write_audit(p_school_id, 'school_profile.contact_updated', 'School Information', 'school_profile', p_school_id, '{}'::jsonb);
end; $$;

create table if not exists public.school_address_change_requests (
 id uuid primary key default gen_random_uuid(),
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 request_token text not null unique,
 current_address jsonb not null,
 requested_address jsonb not null,
 reason text not null check (length(btrim(reason)) between 10 and 2000),
 proof jsonb not null default '[]',
 location_photo jsonb not null,
 status text not null default 'submitted' check (status in ('submitted','under_review','approved','rejected','withdrawn')),
 reviewer_note text,
 submitted_by uuid references auth.users(id) on delete set null,
 submitted_by_email text,
 reviewed_by uuid,
 reviewed_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
comment on column public.school_address_change_requests.location_photo is
 'path, name, source (camera|upload), captured_at, and gps {lat,lng,accuracy_m,source: device|photo_metadata} as reported by the browser. RADX has not verified these coordinates.';
create unique index if not exists school_address_change_one_open on public.school_address_change_requests(school_id) where status in ('submitted','under_review');
alter table public.school_address_change_requests enable row level security;
revoke all on public.school_address_change_requests from anon, authenticated;
grant select on public.school_address_change_requests to authenticated;
grant all on public.school_address_change_requests to service_role;
drop policy if exists "School Admin reads address requests" on public.school_address_change_requests;
create policy "School Admin reads address requests" on public.school_address_change_requests for select to authenticated using (private.is_school_admin(school_id) or private.is_company_admin());

create or replace function private.school_file_ok(p_school_id text, p_bucket text, p_path text)
returns boolean language sql stable security definer set search_path = '' as $$
 select split_part(coalesce(p_path,''),'/',1) = p_school_id and exists (select 1 from storage.objects o where o.bucket_id = p_bucket and o.name = p_path) $$;

create or replace function public.submit_address_change_request(p_school_id text, p_address jsonb, p_reason text, p_proof jsonb, p_photo jsonb)
returns public.school_address_change_requests language plpgsql security definer set search_path = '' as $$
declare v_row public.school_address_change_requests; t public.school_tenants; v_new jsonb; v_old jsonb; v_item jsonb; v_gps jsonb; v_photo jsonb; v_lat numeric; v_lng numeric;
begin
 if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can request an address change' using errcode = '42501'; end if;
 select * into t from public.school_tenants where school_id = p_school_id;
 v_new := jsonb_build_object('address_line_1', left(btrim(coalesce(p_address->>'address_line_1','')),160), 'address_line_2', left(btrim(coalesce(p_address->>'address_line_2','')),160),
  'city_town', left(btrim(coalesce(p_address->>'city_town','')),80), 'state', left(btrim(coalesce(p_address->>'state','')),80), 'pincode', btrim(coalesce(p_address->>'pincode','')));
 v_old := jsonb_build_object('address_line_1', coalesce(t.address_line_1,''), 'address_line_2', coalesce(t.address_line_2,''), 'city_town', coalesce(t.city_town,''), 'state', coalesce(t.state,''), 'pincode', coalesce(t.pincode,''));
 if length(v_new->>'address_line_1') < 4 or length(v_new->>'city_town') < 2 or length(v_new->>'state') < 2 or v_new->>'pincode' !~ '^[1-9][0-9]{5}$' then
  raise exception 'Enter the full new address with a valid 6-digit pincode'; end if;
 if v_new = v_old then raise exception 'The new address is the same as the registered address'; end if;
 if length(btrim(coalesce(p_reason,''))) < 10 then raise exception 'Explain the reason for the change (at least 10 characters)'; end if;
 if jsonb_typeof(p_proof) is distinct from 'array' or jsonb_array_length(p_proof) not between 1 and 5 then raise exception 'Attach 1 to 5 proof documents'; end if;
 for v_item in select * from jsonb_array_elements(p_proof) loop
  if not private.school_file_ok(p_school_id, 'school-admin-requests', v_item->>'path') then raise exception 'A proof document could not be verified. Upload it again'; end if;
 end loop;
 if not private.school_file_ok(p_school_id, 'school-admin-requests', p_photo->>'path') then raise exception 'Add a photo of the new location'; end if;
 if jsonb_typeof(p_photo->'gps') = 'object' then
  begin v_lat := (p_photo#>>'{gps,lat}')::numeric; v_lng := (p_photo#>>'{gps,lng}')::numeric; exception when others then raise exception 'Invalid location'; end;
  if v_lat is null or v_lng is null or abs(v_lat) > 90 or abs(v_lng) > 180 then raise exception 'Invalid location'; end if;
  v_gps := jsonb_build_object('lat', v_lat, 'lng', v_lng, 'accuracy_m', p_photo#>'{gps,accuracy_m}', 'source', case when p_photo#>>'{gps,source}' = 'photo_metadata' then 'photo_metadata' else 'device' end);
 end if;
 v_photo := jsonb_build_object('path', p_photo->>'path', 'name', left(coalesce(p_photo->>'name',''),160), 'source', case when p_photo->>'source' = 'camera' then 'camera' else 'upload' end,
  'captured_at', left(p_photo->>'captured_at',40), 'gps', v_gps, 'verified', false);
 if exists (select 1 from public.school_address_change_requests where school_id = p_school_id and status in ('submitted','under_review')) then
  raise exception 'An address change request is already open for this school'; end if;
 insert into public.school_address_change_requests(school_id, request_token, current_address, requested_address, reason, proof, location_photo, submitted_by, submitted_by_email)
 values (p_school_id, private.new_request_token('ADR'), v_old, v_new, btrim(p_reason),
  (select jsonb_agg(jsonb_build_object('path', x->>'path', 'name', left(coalesce(x->>'name',''),160))) from jsonb_array_elements(p_proof) x), v_photo,
  (select auth.uid()), (select u.email from auth.users u where u.id = (select auth.uid()))) returning * into v_row;
 perform private.write_audit(p_school_id, 'address_request.submitted', 'School Information', 'address_request', v_row.id::text, '{}'::jsonb, 'pending', v_row.request_token);
 return v_row;
end; $$;

create or replace function public.withdraw_address_change_request(p_request_id uuid)
returns public.school_address_change_requests language plpgsql security definer set search_path = '' as $$
declare v_row public.school_address_change_requests;
begin
 select * into v_row from public.school_address_change_requests where id = p_request_id for update;
 if v_row.id is null or not private.is_school_admin(v_row.school_id) then raise exception 'Request not found'; end if;
 if v_row.status not in ('submitted','under_review') then raise exception 'Only open requests can be withdrawn'; end if;
 update public.school_address_change_requests set status = 'withdrawn', updated_at = now() where id = p_request_id returning * into v_row;
 perform private.write_audit(v_row.school_id, 'address_request.withdrawn', 'School Information', 'address_request', v_row.id::text, '{}'::jsonb, 'success', v_row.request_token);
 return v_row;
end; $$;

create or replace function public.review_address_change_request(p_request_id uuid, p_decision text, p_note text default null)
returns public.school_address_change_requests language plpgsql security definer set search_path = '' as $$
declare v_row public.school_address_change_requests; a jsonb;
begin
 if not private.is_company_admin() then raise exception 'Only authorised RADX reviewers can review this request' using errcode = '42501'; end if;
 if p_decision not in ('under_review','approved','rejected') then raise exception 'Invalid decision'; end if;
 if p_decision = 'rejected' and length(btrim(coalesce(p_note,''))) < 5 then raise exception 'Give the school the reason for the rejection'; end if;
 select * into v_row from public.school_address_change_requests where id = p_request_id for update;
 if v_row.id is null then raise exception 'Request not found'; end if;
 if v_row.status not in ('submitted','under_review') then raise exception 'This request is already closed'; end if;
 if p_decision = 'approved' then
  a := v_row.requested_address;
  perform set_config('acadamix.address_change_approved','on',true);
  update public.school_tenants set address_line_1 = a->>'address_line_1', address_line_2 = nullif(a->>'address_line_2',''), city_town = a->>'city_town', state = a->>'state', pincode = a->>'pincode' where school_id = v_row.school_id;
  perform set_config('acadamix.address_change_approved','off',true);
 end if;
 update public.school_address_change_requests set status = p_decision, reviewer_note = coalesce(nullif(btrim(p_note),''), reviewer_note), reviewed_by = (select auth.uid()),
  reviewed_at = case when p_decision = 'under_review' then null else now() end, updated_at = now() where id = p_request_id returning * into v_row;
 perform private.write_audit(v_row.school_id, 'address_request.'||p_decision, 'School Information', 'address_request', v_row.id::text, '{}'::jsonb,
  case p_decision when 'approved' then 'success' when 'rejected' then 'failure' else 'pending' end, v_row.request_token);
 return v_row;
end; $$;

-- The request appears in the RADX Control Center inbox like the other school requests.
select private.swap_in_function('private.platform_link_school_request()', '  else
   v_cat := case when new.request_type', '  elsif tg_table_name = ''school_address_change_requests'' then
   v_cat := ''profile_change'';
   v_title := ''Address change request'';
   v_desc := coalesce(new.reason,'''');
   v_status := case new.status when ''approved'' then ''approved'' when ''rejected'' then ''rejected'' when ''withdrawn'' then ''resolved''
                 when ''under_review'' then ''under_review'' else ''new'' end;
  else
   v_cat := case when new.request_type');
drop trigger if exists platform_link_request on public.school_address_change_requests;
create trigger platform_link_request after insert or update of status on public.school_address_change_requests for each row execute function private.platform_link_school_request();

select private.swap_in_function('public.cc_request_action(uuid,text,jsonb)', '   elsif r.source_table = ''school_subscription_requests'' and',
 '   elsif r.source_table = ''school_address_change_requests'' then
    perform public.review_address_change_request(r.source_id::uuid, v_status, nullif(v_body,''''));
   elsif r.source_table = ''school_subscription_requests'' and');
select private.swap_in_function('public.cc_request_detail(uuid)', ' elsif r.source_table = ''school_subscription_requests'' then',
 ' elsif r.source_table = ''school_address_change_requests'' then
  select jsonb_build_object(''kind'', ''address'', ''current'', s.current_address, ''requested'', s.requested_address, ''reason'', s.reason, ''status'', s.status,
    ''files'', s.proof, ''location_photo'', s.location_photo, ''reviewer_note'', s.reviewer_note) into v_source
  from public.school_address_change_requests s where s.id = r.source_id::uuid;
 elsif r.source_table = ''school_subscription_requests'' then');

-- ---------------------------------------------------------------------
-- RADX Support: tickets for every signed-in user of the school
-- ---------------------------------------------------------------------
alter table public.platform_requests add column if not exists attachments jsonb not null default '[]';
alter table public.platform_request_notes add column if not exists attachments jsonb not null default '[]';
alter table public.platform_requests drop constraint if exists platform_requests_status_check;
alter table public.platform_requests add constraint platform_requests_status_check check (status in ('new','under_review','approved','rejected','in_progress','waiting_user','resolved','closed'));
alter table public.platform_requests drop constraint if exists platform_requests_category_check;
alter table public.platform_requests add constraint platform_requests_category_check check (category in ('school_registration','profile_change','subscription_upgrade','storage_extension','account_recovery',
 'technical_support','platform_access','feature_request','other','website_contact','how_to','billing','data_correction'));

select private.swap_in_function('public.cc_request_action(uuid,text,jsonb)', '''rejected'',''in_progress'',''resolved'') then raise exception ''Invalid status''', '''rejected'',''in_progress'',''waiting_user'',''resolved'',''closed'') then raise exception ''Invalid status''');
select private.swap_in_function('public.cc_request_action(uuid,text,jsonb)', 'if r.status in (''approved'',''rejected'',''resolved'') and v_status not in (''in_progress'',''resolved'')', 'if r.status in (''approved'',''rejected'',''resolved'',''closed'') and v_status not in (''in_progress'',''resolved'',''closed'')');
select private.swap_in_function('public.cc_request_action(uuid,text,jsonb)', 'resolved_at = case when v_status in (''approved'',''rejected'',''resolved'') then now()', 'resolved_at = case when v_status in (''approved'',''rejected'',''resolved'',''closed'') then coalesce(resolved_at, now())');
select private.swap_in_function('public.cc_request_detail(uuid)', '''body'', n.body, ''author''', '''body'', n.body, ''attachments'', n.attachments, ''author''');

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('school-support','school-support',false,5242880,array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function private.is_school_user(p_school_id text)
returns boolean language sql stable security definer set search_path = '' as $$
 select exists (select 1 from public.school_tenants t where t.school_id = p_school_id and t.admin_user_id = (select auth.uid()))
  or exists (select 1 from public.school_user_roles r where r.school_id = p_school_id and r.user_id = (select auth.uid()) and r.status = 'active') $$;
revoke all on function private.is_school_user(text) from public, anon; grant execute on function private.is_school_user(text) to authenticated;

-- Path {school_id}/{user_id}/{uuid}.{ext}. Suspended schools can still reach support.
drop policy if exists "School users upload support files" on storage.objects;
create policy "School users upload support files" on storage.objects for insert to authenticated
 with check (bucket_id = 'school-support' and (storage.foldername(name))[2] = (select auth.uid())::text and private.is_school_user((storage.foldername(name))[1]));
drop policy if exists "School users read own support files" on storage.objects;
create policy "School users read own support files" on storage.objects for select to authenticated
 using (bucket_id = 'school-support' and (((storage.foldername(name))[2] = (select auth.uid())::text and private.is_school_user((storage.foldername(name))[1])) or private.is_school_admin((storage.foldername(name))[1])));

create or replace function private.support_files(p_school_id text, p_files jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb; v_out jsonb := '[]';
begin
 if p_files is null or p_files = 'null'::jsonb then return v_out; end if;
 if jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) > 5 then raise exception 'Attach up to 5 files'; end if;
 for v in select * from jsonb_array_elements(p_files) loop
  if split_part(v->>'path','/',2) <> (select auth.uid())::text or not private.school_file_ok(p_school_id, 'school-support', v->>'path') then raise exception 'An attachment could not be verified. Upload it again'; end if;
  v_out := v_out || jsonb_build_object('path', v->>'path', 'name', left(coalesce(v->>'name','file'),160));
 end loop;
 return v_out;
end; $$;

create or replace function public.submit_support_ticket(p_school_id text, p_category text, p_subject text, p_description text, p_attachments jsonb default '[]')
returns public.platform_requests language plpgsql security definer set search_path = '' as $$
declare v public.platform_requests; v_uid uuid := (select auth.uid());
begin
 if v_uid is null or not private.is_school_user(p_school_id) then raise exception 'Sign in to your school to contact support' using errcode = '42501'; end if;
 if p_category is null or p_category not in ('technical_support','how_to','billing','account_recovery','data_correction','feature_request','platform_access','other') then raise exception 'Choose a category'; end if;
 if length(btrim(coalesce(p_subject,''))) not between 4 and 160 then raise exception 'Enter a subject (4 to 160 characters)'; end if;
 if length(btrim(coalesce(p_description,''))) not between 10 and 4000 then raise exception 'Describe the problem (10 to 4000 characters)'; end if;
 if (select count(*) from public.platform_requests where school_id = p_school_id and submitted_by = v_uid and created_at > now() - interval '1 hour') >= 10 then raise exception 'Too many tickets in the last hour. Please wait and try again.'; end if;
 insert into public.platform_requests(request_no, school_id, category, title, description, submitted_by, submitted_by_email, attachments)
 values (private.new_request_token('TKT'), p_school_id, p_category, btrim(p_subject), btrim(p_description), v_uid, (select email from auth.users where id = v_uid), private.support_files(p_school_id, p_attachments)) returning * into v;
 perform private.write_audit(p_school_id, 'support_ticket.submitted', 'RADX Support', 'platform_request', v.id::text, jsonb_build_object('category', p_category), 'success', v.request_no);
 return v;
end; $$;

create or replace function private.own_ticket(p_school_id text, p_request_id uuid)
returns public.platform_requests language plpgsql stable security definer set search_path = '' as $$
declare v public.platform_requests;
begin
 select * into v from public.platform_requests r where r.id = p_request_id and r.school_id = p_school_id and private.is_school_user(p_school_id)
  and (r.submitted_by = (select auth.uid()) or exists (select 1 from public.school_tenants t where t.school_id = p_school_id and t.admin_user_id = (select auth.uid())));
 if v.id is null then raise exception 'Ticket not found' using errcode = '42501'; end if;
 return v;
end; $$;

create or replace function public.list_support_tickets(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_admin boolean := exists (select 1 from public.school_tenants t where t.school_id = p_school_id and t.admin_user_id = v_uid);
begin
 if v_uid is null or not private.is_school_user(p_school_id) then raise exception 'Sign in to your school to see support tickets' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'request_no', r.request_no, 'category', r.category, 'title', r.title, 'description', r.description, 'status', r.status,
   'resolution', r.resolution, 'attachments', r.attachments, 'created_at', r.created_at, 'updated_at', r.updated_at, 'mine', r.submitted_by = v_uid, 'submitted_by', case when v_admin then r.submitted_by_email end,
   'is_linked', r.source_table is not null,
   'messages', coalesce((select jsonb_agg(jsonb_build_object('kind', n.kind, 'body', n.body, 'attachments', n.attachments, 'created_at', n.created_at) order by n.created_at)
     from public.platform_request_notes n where n.request_id = r.id and n.kind in ('reply','school_message','status')), '[]'::jsonb)) order by r.created_at desc)
  from public.platform_requests r where r.school_id = p_school_id and (v_admin or r.submitted_by = v_uid)), '[]'::jsonb);
end; $$;

create or replace function public.reply_support_ticket(p_school_id text, p_request_id uuid, p_body text, p_attachments jsonb default '[]')
returns void language plpgsql security definer set search_path = '' as $$
declare v public.platform_requests := private.own_ticket(p_school_id, p_request_id);
begin
 if v.status = 'closed' then raise exception 'This ticket is closed. Open a new ticket'; end if;
 if length(btrim(coalesce(p_body,''))) not between 1 and 4000 then raise exception 'Message must be 1-4000 characters'; end if;
 insert into public.platform_request_notes(request_id, author_id, kind, body, attachments) values (v.id, (select auth.uid()), 'school_message', btrim(p_body), private.support_files(p_school_id, p_attachments));
 update public.platform_requests set updated_at = now(), status = case when status in ('waiting_user','resolved') and source_table is null then 'in_progress' else status end,
  resolved_at = case when status = 'resolved' and source_table is null then null else resolved_at end where id = v.id;
 perform private.platform_emit('platform_request.message', 'request_msg:'||v.id||':'||extract(epoch from clock_timestamp())::text, p_school_id, 'requests', jsonb_build_object('request_id', v.id));
end; $$;

create or replace function public.close_support_ticket(p_school_id text, p_request_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.platform_requests := private.own_ticket(p_school_id, p_request_id);
begin
 if v.source_table is not null then raise exception 'Withdraw this request where you made it'; end if;
 if v.status = 'closed' then return; end if;
 update public.platform_requests set status = 'closed', resolved_at = coalesce(resolved_at, now()), updated_at = now() where id = v.id;
 insert into public.platform_request_notes(request_id, author_id, kind, body) values (v.id, (select auth.uid()), 'status', 'Closed by the school');
end; $$;

-- ---------------------------------------------------------------------
-- GPS devices: what went wrong last
-- ---------------------------------------------------------------------
alter table public.school_bus_gps_devices add column if not exists last_error text;
alter table public.school_bus_gps_devices add column if not exists last_error_at timestamptz;

-- RADX records the checked data terms of a model in the Control Center.
select private.swap_in_function('public.cc_ai_update(text,jsonb,text)', 'update public.ai_platform_models set is_enabled = coalesce(', 'update public.ai_platform_models set data_terms = coalesce(p_params->>''data_terms'', data_terms), is_enabled = coalesce(');

do $$ declare f text; begin
 foreach f in array array['update_school_contact_phone(text,text)','submit_address_change_request(text,jsonb,text,jsonb,jsonb)','withdraw_address_change_request(uuid)','review_address_change_request(uuid,text,text)',
  'submit_support_ticket(text,text,text,text,jsonb)','list_support_tickets(text)','reply_support_ticket(text,uuid,text,jsonb)','close_support_ticket(text,uuid)'] loop
  execute 'revoke all on function public.'||f||' from public, anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
 foreach f in array array['school_file_ok(text,text,text)','support_files(text,jsonb)','own_ticket(text,uuid)','student_standard(jsonb)','fee_signature_ok(text)'] loop
  execute 'revoke all on function private.'||f||' from public, anon, authenticated';
 end loop;
end $$;

commit;
