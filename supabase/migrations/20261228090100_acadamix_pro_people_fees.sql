-- Acadamix Pro upgrade, part 2: people photos, one parent record, fee collection.
-- Adds columns and tables; no record is deleted or rewritten.
begin;

-- Changes one phrase inside an existing function. Fails loudly when the function is not what we expect.
create or replace function private.swap_in_function(p_fn regprocedure, p_from text, p_to text)
returns void language plpgsql set search_path = '' as $$
declare v text := pg_get_functiondef(p_fn);
begin
 if position(p_to in v) > 0 then return; end if;
 if position(p_from in v) = 0 then raise exception 'Function % no longer contains: %', p_fn, left(p_from, 120); end if;
 execute replace(v, p_from, p_to);
end; $$;
revoke all on function private.swap_in_function(regprocedure, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Photos: private bucket, path {school_id}/{person_id}/{uuid}.{ext}
-- ---------------------------------------------------------------------
alter table public.school_people add column if not exists photo_path text;
alter table public.school_people drop constraint if exists school_people_photo_path_check;
alter table public.school_people add constraint school_people_photo_path_check
 check (photo_path is null or photo_path like replace(replace(school_id,'_','\_'),'%','\%')||'/'||replace(replace(person_id,'_','\_'),'%','\%')||'/%');

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('school-person-photos','school-person-photos',false,2097152,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function private.can_edit_person(p_school_id text, p_person_id text)
returns boolean language sql stable security definer set search_path = '' as $$
 select private.is_school_admin(p_school_id) or exists (
  select 1 from public.school_people p where p.school_id = p_school_id and p.person_id = p_person_id
   and private.has_page(p_school_id, case p.record_type
     when 'Student' then array['Create Student','Students Data'] when 'Teacher' then array['Create Teacher','Teachers']
     when 'Staff' then array['Create Staff','Staff'] else array['Create Driver & Cleaner','Driver & Cleaner'] end));
$$;
revoke all on function private.can_edit_person(text, text) from public, anon;
grant execute on function private.can_edit_person(text, text) to authenticated;

drop policy if exists "People editors upload photos" on storage.objects;
create policy "People editors upload photos" on storage.objects for insert to authenticated
 with check (bucket_id = 'school-person-photos' and private.can_edit_person((storage.foldername(name))[1], (storage.foldername(name))[2]));
-- Whoever may read the person's record may see the photo: the inner query runs under that table's own rules.
drop policy if exists "People readers see photos" on storage.objects;
create policy "People readers see photos" on storage.objects for select to authenticated
 using (bucket_id = 'school-person-photos' and exists (select 1 from public.school_people p
  where p.school_id = (storage.foldername(name))[1] and p.person_id = (storage.foldername(name))[2]));
drop policy if exists "People editors remove photos" on storage.objects;
create policy "People editors remove photos" on storage.objects for delete to authenticated
 using (bucket_id = 'school-person-photos' and private.can_edit_person((storage.foldername(name))[1], (storage.foldername(name))[2]));

/** Points a person's record at an uploaded photo, or removes it (null). Returns the previous path. */
create or replace function public.set_person_photo(p_school_id text, p_person_id text, p_path text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_old text;
begin
 if not private.can_edit_person(p_school_id, p_person_id) then raise exception 'You cannot change this person''s photo' using errcode = '42501'; end if;
 select photo_path into v_old from public.school_people where school_id = p_school_id and person_id = p_person_id for update;
 if not found then raise exception 'Person not found'; end if;
 if p_path is not null and (split_part(p_path,'/',1) <> p_school_id or split_part(p_path,'/',2) <> p_person_id
   or not exists (select 1 from storage.objects o where o.bucket_id = 'school-person-photos' and o.name = p_path)) then
  raise exception 'The photo could not be verified. Upload it again';
 end if;
 update public.school_people set photo_path = p_path, updated_at = now() where school_id = p_school_id and person_id = p_person_id;
 perform private.write_audit(p_school_id, case when p_path is null then 'person.photo_removed' else 'person.photo_updated' end, 'Peoples', 'school_person', p_person_id, '{}'::jsonb);
 return v_old;
end; $$;

-- ---------------------------------------------------------------------
-- Parent Book: one edit updates the parent on every linked child
-- ---------------------------------------------------------------------
create or replace function public.update_school_parent(p_school_id text, p_student_ids text[], p_changes jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare k text; v text; v_clean jsonb := '{}'; r public.school_people; d jsonb; n integer := 0;
 v_allowed constant text[] := array['father_name','father_phone','mother_name','mother_phone','guardian_name','guardian_phone','guardian_relationship','primary_contact','address','town_city','sub_town'];
begin
 if not private.has_page(p_school_id, array['Parent Book']) then raise exception 'You cannot change parent records' using errcode = '42501'; end if;
 if coalesce(array_length(p_student_ids,1),0) not between 1 and 30 then raise exception 'Choose the linked students'; end if;
 if p_changes is null or jsonb_typeof(p_changes) <> 'object' or p_changes = '{}'::jsonb then raise exception 'Nothing to change'; end if;
 for k, v in select * from jsonb_each_text(p_changes) loop
  if not k = any(v_allowed) then raise exception 'This field cannot be changed here: %', k; end if;
  v := left(btrim(coalesce(v,'')), 160);
  if k like '%\_phone' and v <> '' then
   v := regexp_replace(v, '\D', '', 'g');
   if length(v) = 12 and v like '91%' then v := substr(v,3); elsif length(v) = 11 and v like '0%' then v := substr(v,2); end if;
   if v !~ '^[6-9][0-9]{9}$' then raise exception 'Enter a valid 10-digit mobile number for the %', split_part(k,'_',1); end if;
   v := '+91'||v;
  end if;
  if k = 'primary_contact' and v not in ('Father','Mother','Guardian') then raise exception 'Choose Father, Mother or Guardian as the primary contact'; end if;
  v_clean := v_clean || jsonb_build_object(k, v);
 end loop;
 for r in select * from public.school_people where school_id = p_school_id and record_type = 'Student' and person_id = any(p_student_ids) for update loop
  d := r.details || v_clean;
  -- Records imported earlier keep the numbers under *_mobile.
  if coalesce(d->>'father_phone', d->>'father_mobile','') = '' and coalesce(d->>'mother_phone', d->>'mother_mobile','') = '' and coalesce(d->>'guardian_phone', d->>'guardian_mobile','') = '' then
   raise exception '% must keep at least one parent mobile number', r.full_name; end if;
  if coalesce(d->>'primary_contact','') <> '' and coalesce(d->>(lower(d->>'primary_contact')||'_phone'), d->>(lower(d->>'primary_contact')||'_mobile'),'') = '' then
   raise exception 'The primary contact of % has no mobile number', r.full_name; end if;
  update public.school_people set details = d, updated_at = now() where id = r.id;
  n := n + 1;
 end loop;
 if n <> (select count(distinct x) from unnest(p_student_ids) x) then raise exception 'A linked student was not found in this school'; end if;
 perform private.write_audit(p_school_id, 'parent.updated', 'Peoples', 'school_parent', p_student_ids[1],
  jsonb_build_object('students', to_jsonb(p_student_ids), 'fields', (select jsonb_agg(x) from jsonb_object_keys(v_clean) x)));
 return n;
end; $$;

-- ---------------------------------------------------------------------
-- Fee collection: receipts, discounts and drawn signatures
-- ---------------------------------------------------------------------
create table if not exists public.school_fee_receipts (
 id uuid primary key default gen_random_uuid(),
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 receipt_number text not null,
 academic_year text not null,
 student_person_id text not null,
 fee_total numeric(12,2) not null check (fee_total >= 0),
 discount_total numeric(12,2) not null default 0 check (discount_total >= 0),
 paid_total numeric(12,2) not null check (paid_total >= 0),
 balance_after numeric(12,2) not null default 0,
 payment_method text not null check (payment_method in ('Cash','UPI','Bank Transfer','Card','Cheque')),
 transaction_reference text,
 paid_on date not null,
 notes text,
 cashier_name text not null,
 snapshot jsonb not null,
 request_key uuid not null,
 collected_by uuid references auth.users(id) on delete set null,
 created_at timestamptz not null default now(),
 unique (school_id, receipt_number), unique (school_id, request_key), unique (school_id, id),
 foreign key (school_id, student_person_id) references public.school_people(school_id, person_id) on update cascade on delete restrict,
 check (paid_total > 0 or discount_total > 0)
);
create index if not exists school_fee_receipts_student on public.school_fee_receipts(school_id, student_person_id, created_at desc);

alter table public.school_fee_payments add column if not exists receipt_id uuid;
alter table public.school_fee_payments drop constraint if exists school_fee_payments_receipt_fk;
alter table public.school_fee_payments add constraint school_fee_payments_receipt_fk foreign key (school_id, receipt_id) references public.school_fee_receipts(school_id, id) on delete restrict;
create index if not exists school_fee_payments_receipt on public.school_fee_payments(school_id, receipt_id);

create table if not exists public.school_fee_discounts (
 id uuid primary key default gen_random_uuid(),
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 receipt_id uuid not null,
 fee_structure_id uuid not null,
 student_person_id text not null,
 original_amount numeric(12,2) not null check (original_amount > 0),
 discount_amount numeric(12,2) not null check (discount_amount > 0),
 reason text not null check (length(btrim(reason)) between 5 and 500),
 recommended_by_person_id text not null,
 recommended_by_name text not null,
 status text not null default 'approved' check (status in ('approved','revoked')),
 approved_by uuid references auth.users(id) on delete set null,
 approved_at timestamptz not null default now(),
 revoked_by uuid references auth.users(id) on delete set null,
 revoked_at timestamptz,
 revoke_reason text,
 foreign key (school_id, receipt_id) references public.school_fee_receipts(school_id, id) on delete restrict,
 foreign key (school_id, fee_structure_id) references public.school_fee_structures(school_id, id) on delete restrict,
 foreign key (school_id, student_person_id) references public.school_people(school_id, person_id) on update cascade on delete restrict
);
create index if not exists school_fee_discounts_student on public.school_fee_discounts(school_id, student_person_id) where status = 'approved';

create table if not exists public.school_fee_signatures (
 id uuid primary key default gen_random_uuid(),
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 receipt_id uuid not null,
 signer_role text not null check (signer_role in ('cashier','recommender')),
 signer_name text not null,
 signer_person_id text,
 image text not null check (image like 'data:image/png;base64,%' and length(image) between 400 and 200000),
 image_sha256 text not null,
 recorded_by uuid references auth.users(id) on delete set null,
 signed_at timestamptz not null default now(),
 unique (receipt_id, signer_role),
 foreign key (school_id, receipt_id) references public.school_fee_receipts(school_id, id) on delete restrict
);

create table if not exists private.school_fee_counters (
 school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 academic_year text not null, last_number integer not null default 0, primary key (school_id, academic_year)
);

do $$ declare t text; begin
 foreach t in array array['school_fee_receipts','school_fee_discounts','school_fee_signatures'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on public.%I from anon, authenticated', t);
  execute format('grant select on public.%I to authenticated', t);
  execute format('grant all on public.%I to service_role', t);
  execute format('drop policy if exists "Finance users read" on public.%I', t);
  execute format('create policy "Finance users read" on public.%I for select to authenticated using (private.has_page(school_id, %L))', t,
   case when t = 'school_fee_signatures' then '{Finance,Fees}' else '{Finance,Fees,"Pending Fees"}' end);
  execute format('drop policy if exists radx_block_suspended_school on public.%I', t);
  execute format('create policy radx_block_suspended_school on public.%I as restrictive for all to authenticated using (not private.school_is_suspended(school_id)) with check (not private.school_is_suspended(school_id))', t);
 end loop;
end $$;

-- Money is recorded only by the function below, so amounts, receipt numbers and signatures cannot be skipped.
drop policy if exists "Cashiers and admins record fee payments" on public.school_fee_payments;
revoke insert, update, delete, truncate on public.school_fee_payments from anon, authenticated;

create or replace function private.student_standard(p_details jsonb) returns text language sql immutable set search_path = '' as $$
 select coalesce(nullif(btrim(p_details->>'joining_standard'),''), nullif(btrim(p_details->>'standard'),''), '') $$;

create or replace function private.fee_signature_ok(p text) returns boolean language sql immutable set search_path = '' as $$
 select coalesce(p like 'data:image/png;base64,iVBORw0KGgo%' and length(p) between 400 and 200000 and substr(p, 23) ~ '^[A-Za-z0-9+/]+={0,2}$', false) $$;

create or replace function public.collect_school_fee(p_school_id text, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 v_uid uuid := (select auth.uid()); v_key uuid; st public.school_people; f public.school_fee_structures; v_line jsonb; rec public.school_people;
 v_year text; v_method text := p->>'payment_method'; v_paid_on date; v_today date := (now() at time zone 'Asia/Kolkata')::date;
 v_cashier text := btrim(coalesce(p->>'cashier_name','')); v_ref text := nullif(left(btrim(coalesce(p->>'transaction_reference','')),80),'');
 v_amount numeric; v_disc numeric; v_due numeric; v_fee numeric := 0; v_dtot numeric := 0; v_ptot numeric := 0; v_bal numeric := 0;
 v_lines jsonb := '[]'; v_seen uuid[] := '{}'; v_reason text := btrim(coalesce(p#>>'{discount,reason}','')); v_rname text;
 v_no int; v_number text; r public.school_fee_receipts; t public.school_tenants; i int := 0;
begin
 if v_uid is null or not private.has_page(p_school_id, array['Finance','Fees']) then raise exception 'You cannot collect fees for this school' using errcode = '42501'; end if;
 begin v_key := (p->>'request_key')::uuid; v_paid_on := coalesce(nullif(p->>'paid_on','')::date, v_today);
 exception when others then raise exception 'Invalid payment details'; end;
 if v_key is null then raise exception 'Invalid payment details'; end if;
 -- One collection at a time per school: no double receipt numbers and no paying the same balance twice.
 perform pg_advisory_xact_lock(hashtextextended('acadamix_fee:'||p_school_id, 0));
 select * into r from public.school_fee_receipts where school_id = p_school_id and request_key = v_key;
 if r.id is not null then return to_jsonb(r) || jsonb_build_object('repeated', true); end if;

 select * into st from public.school_people where school_id = p_school_id and person_id = p->>'student_person_id' and record_type = 'Student';
 if st.id is null then raise exception 'Choose a student of this school'; end if;
 if v_method is null or v_method not in ('Cash','UPI','Bank Transfer','Card','Cheque') then raise exception 'Choose a payment method'; end if;
 if v_paid_on > v_today or v_paid_on < v_today - 366 then raise exception 'Enter a valid payment date'; end if;
 if length(v_cashier) not between 2 and 120 then raise exception 'Enter the cashier''s name'; end if;
 if not private.fee_signature_ok(p->>'cashier_signature') then raise exception 'The cashier''s signature is required. A typed name is not a signature'; end if;
 if jsonb_typeof(p->'lines') is distinct from 'array' or jsonb_array_length(p->'lines') not between 1 and 20 then raise exception 'Choose at least one fee'; end if;

 for v_line in select * from jsonb_array_elements(p->'lines') loop
  begin
   select * into f from public.school_fee_structures where school_id = p_school_id and id = (v_line->>'fee_structure_id')::uuid and is_active;
   v_amount := round(coalesce((v_line->>'amount')::numeric,0),2); v_disc := round(coalesce((v_line->>'discount')::numeric,0),2);
  exception when invalid_text_representation then raise exception 'Invalid amount'; end;
  if f.id is null then raise exception 'This fee is no longer available'; end if;
  if f.id = any(v_seen) then raise exception '% is listed twice', f.fee_name; end if;
  v_seen := array_append(v_seen, f.id);
  if f.standard_name not in ('All Standards', private.student_standard(st.details)) then raise exception '% is not a fee of this student''s standard', f.fee_name; end if;
  if v_year is not null and v_year <> f.academic_year then raise exception 'Collect fees of one academic year at a time'; end if;
  v_year := f.academic_year;
  if v_amount < 0 or v_disc < 0 or v_amount + v_disc = 0 or v_amount = 'NaN' or v_disc = 'NaN' then raise exception 'Enter an amount for %', f.fee_name; end if;
  v_due := f.amount
   - coalesce((select sum(x.discount_amount) from public.school_fee_discounts x where x.school_id = p_school_id and x.fee_structure_id = f.id and x.student_person_id = st.person_id and x.status = 'approved'),0)
   - coalesce((select sum(x.paid_amount) from public.school_fee_payments x where x.school_id = p_school_id and x.fee_structure_id = f.id and x.student_person_id = st.person_id),0);
  if v_amount + v_disc > v_due then raise exception 'Only Rs.% is pending for %', trim(to_char(greatest(v_due,0),'FM99999990.00')), f.fee_name; end if;
  v_fee := v_fee + v_due; v_dtot := v_dtot + v_disc; v_ptot := v_ptot + v_amount;
  v_lines := v_lines || jsonb_build_object('fee_structure_id', f.id, 'fee_name', f.fee_name, 'fee_amount', f.amount, 'due_before', v_due, 'discount', v_disc, 'payable', v_due - v_disc, 'paid', v_amount, 'balance', v_due - v_disc - v_amount);
 end loop;

 if v_dtot > 0 then
  if length(v_reason) not between 5 and 500 then raise exception 'Give the reason for the discount'; end if;
  select * into rec from public.school_people where school_id = p_school_id and person_id = p#>>'{discount,recommended_by}' and record_type in ('Teacher','Staff');
  if rec.id is null then raise exception 'Choose the staff member who recommended the discount'; end if;
  if not private.fee_signature_ok(p#>>'{discount,signature}') then raise exception 'The signature of % is required for the discount', rec.full_name; end if;
  if p#>>'{discount,signature}' = p->>'cashier_signature' then raise exception 'The cashier and the recommending staff member must each sign'; end if;
  v_rname := rec.full_name;
 end if;

 select coalesce(sum(greatest(x.amount
   - coalesce((select sum(d.discount_amount) from public.school_fee_discounts d where d.school_id = p_school_id and d.fee_structure_id = x.id and d.student_person_id = st.person_id and d.status = 'approved'),0)
   - coalesce((select sum(y.paid_amount) from public.school_fee_payments y where y.school_id = p_school_id and y.fee_structure_id = x.id and y.student_person_id = st.person_id),0),0)),0) - v_dtot - v_ptot
  into v_bal from public.school_fee_structures x where x.school_id = p_school_id and x.is_active and x.academic_year = v_year and x.standard_name in ('All Standards', private.student_standard(st.details));

 loop
  insert into private.school_fee_counters(school_id, academic_year, last_number) values (p_school_id, v_year, 1)
   on conflict (school_id, academic_year) do update set last_number = private.school_fee_counters.last_number + 1 returning last_number into v_no;
  v_number := 'RCT-'||coalesce(nullif(substr(regexp_replace(v_year,'\D','','g'),3),''),'0')||'-'||lpad(v_no::text,6,'0');
  exit when not exists (select 1 from public.school_fee_payments x where x.school_id = p_school_id and x.receipt_number = v_number)
   and not exists (select 1 from public.school_fee_receipts x where x.school_id = p_school_id and x.receipt_number = v_number);
 end loop;
 select * into t from public.school_tenants where school_id = p_school_id;

 insert into public.school_fee_receipts(school_id, receipt_number, academic_year, student_person_id, fee_total, discount_total, paid_total, balance_after,
   payment_method, transaction_reference, paid_on, notes, cashier_name, request_key, collected_by, snapshot)
 values (p_school_id, v_number, v_year, st.person_id, v_fee, v_dtot, v_ptot, greatest(v_bal,0), v_method, v_ref, v_paid_on, nullif(left(btrim(coalesce(p->>'notes','')),500),''), v_cashier, v_key, v_uid,
  jsonb_build_object('school', jsonb_build_object('name', t.school_name, 'address', concat_ws(', ', t.address_line_1, t.address_line_2, t.city_town, t.state, t.pincode)),
   'student', jsonb_build_object('id', st.person_id, 'name', st.full_name, 'admission_number', coalesce(nullif(st.details->>'admission_number',''), st.person_id),
     'standard', private.student_standard(st.details), 'section', coalesce(st.details->>'section','')),
   'parent', jsonb_build_object('name', left(coalesce(p#>>'{parent,name}',''),120), 'phone', left(coalesce(p#>>'{parent,phone}',''),20), 'relationship', left(coalesce(p#>>'{parent,relationship}',''),40)),
   'lines', v_lines,
   'discount', case when v_dtot > 0 then jsonb_build_object('reason', v_reason, 'recommended_by', v_rname, 'recommended_by_id', rec.person_id, 'approved_at', now()) end))
 returning * into r;

 for v_line in select * from jsonb_array_elements(v_lines) loop
  if (v_line->>'discount')::numeric > 0 then
   insert into public.school_fee_discounts(school_id, receipt_id, fee_structure_id, student_person_id, original_amount, discount_amount, reason, recommended_by_person_id, recommended_by_name, approved_by)
   values (p_school_id, r.id, (v_line->>'fee_structure_id')::uuid, st.person_id, (v_line->>'fee_amount')::numeric, (v_line->>'discount')::numeric, v_reason, rec.person_id, v_rname, v_uid);
  end if;
  if (v_line->>'paid')::numeric > 0 then
   i := i + 1;
   insert into public.school_fee_payments(school_id, fee_structure_id, student_person_id, academic_year, receipt_number, paid_amount, payment_method, transaction_reference, paid_on, notes, received_by, receipt_id)
   values (p_school_id, (v_line->>'fee_structure_id')::uuid, st.person_id, v_year, v_number||case when i > 1 then '/'||i else '' end, (v_line->>'paid')::numeric, v_method, v_ref, v_paid_on, r.notes, v_uid, r.id);
  end if;
 end loop;

 insert into public.school_fee_signatures(school_id, receipt_id, signer_role, signer_name, image, image_sha256, recorded_by)
 values (p_school_id, r.id, 'cashier', v_cashier, p->>'cashier_signature', encode(sha256(convert_to(p->>'cashier_signature','UTF8')),'hex'), v_uid);
 if v_dtot > 0 then
  insert into public.school_fee_signatures(school_id, receipt_id, signer_role, signer_name, signer_person_id, image, image_sha256, recorded_by)
  values (p_school_id, r.id, 'recommender', v_rname, rec.person_id, p#>>'{discount,signature}', encode(sha256(convert_to(p#>>'{discount,signature}','UTF8')),'hex'), v_uid);
  perform private.write_audit(p_school_id, 'fee.discount_approved', 'Finance', 'fee_receipt', r.id::text,
   jsonb_build_object('receipt', v_number, 'student', st.person_id, 'discount', v_dtot, 'reason', v_reason, 'recommended_by', rec.person_id));
 end if;
 perform private.write_audit(p_school_id, 'fee.collected', 'Finance', 'fee_receipt', r.id::text,
  jsonb_build_object('receipt', v_number, 'student', st.person_id, 'paid', v_ptot, 'discount', v_dtot, 'method', v_method));
 return to_jsonb(r);
end; $$;

/** What a fee counter needs to find a family and the recommending staff member: names, class and parent contacts, nothing else of the record. */
create or replace function public.get_fee_people(p_school_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
 if not private.has_page(p_school_id, array['Finance','Fees','Pending Fees']) then raise exception 'You cannot open the fee records of this school' using errcode = '42501'; end if;
 return jsonb_build_object(
  'students', coalesce((select jsonb_agg(jsonb_build_object('id', p.person_id, 'name', p.full_name, 'details', (
     select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each_text(p.details) e(k, v)
      where k in ('admission_number','roll_number','joining_standard','standard','section','academic_group','father_name','father_phone','father_mobile','mother_name','mother_phone','mother_mobile','guardian_name','guardian_phone','guardian_mobile','guardian_relationship','primary_contact'))) order by p.full_name, p.person_id)
    from public.school_people p where p.school_id = p_school_id and p.record_type = 'Student'), '[]'::jsonb),
  'staff', coalesce((select jsonb_agg(jsonb_build_object('id', p.person_id, 'name', p.full_name, 'type', p.record_type) order by p.full_name, p.person_id)
    from public.school_people p where p.school_id = p_school_id and p.record_type in ('Teacher','Staff')), '[]'::jsonb));
end; $$;

create or replace function public.revoke_fee_discount(p_school_id text, p_discount_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.school_fee_discounts;
begin
 if not private.is_school_admin(p_school_id) then raise exception 'Only the school Admin can cancel a discount' using errcode = '42501'; end if;
 if length(btrim(coalesce(p_reason,''))) < 5 then raise exception 'Give the reason for cancelling the discount'; end if;
 update public.school_fee_discounts set status = 'revoked', revoked_by = (select auth.uid()), revoked_at = now(), revoke_reason = left(btrim(p_reason),500)
  where id = p_discount_id and school_id = p_school_id and status = 'approved' returning * into d;
 if d.id is null then raise exception 'This discount was already cancelled or does not exist'; end if;
 perform private.write_audit(p_school_id, 'fee.discount_revoked', 'Finance', 'fee_receipt', d.receipt_id::text, jsonb_build_object('discount', d.discount_amount, 'student', d.student_person_id, 'reason', left(btrim(p_reason),500)));
end; $$;

-- One text message per receipt with the receipt's total, and no overdue reminder for a waived balance.
select private.swap_in_function('private.sms_on_fee_payment()', ' if p.id is null then return new; end if;',
 ' if p.id is null then return new; end if;
 if new.receipt_id is not null then
  if new.receipt_number like ''%/%'' then return new; end if;
  select r.paid_total into new.paid_amount from public.school_fee_receipts r where r.id = new.receipt_id;
 end if;');
select private.swap_in_function('public.sms_run_scheduled_automations()',
 'fp.fee_structure_id = f.id and fp.student_person_id = sp.person_id),0) < f.amount loop',
 'fp.fee_structure_id = f.id and fp.student_person_id = sp.person_id),0)
       + coalesce((select sum(fd.discount_amount) from public.school_fee_discounts fd where fd.school_id = a.school_id and fd.fee_structure_id = f.id and fd.student_person_id = sp.person_id and fd.status = ''approved''),0) < f.amount loop');

do $$ declare f text; begin
 foreach f in array array['set_person_photo(text,text,text)','update_school_parent(text,text[],jsonb)','collect_school_fee(text,jsonb)','get_fee_people(text)','revoke_fee_discount(text,uuid,text)'] loop
  execute 'revoke all on function public.'||f||' from public, anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;

commit;
