-- Hostel Management, part 3: hostel fees inside the existing Finance module, dashboard, alerts, student profile and reports.
-- A hostel charge is a row of school_fee_structures that belongs to one student. Collection, receipts, discounts, reminders and pending
-- fees therefore stay in Finance; no payment is stored here.
begin;

-- ---------------------------------------------------------------------
-- Finance: a fee can belong to one student
-- ---------------------------------------------------------------------
alter table public.school_fee_structures add column if not exists student_person_id text;
alter table public.school_fee_structures drop constraint if exists school_fee_structures_student_fk;
alter table public.school_fee_structures add constraint school_fee_structures_student_fk foreign key (school_id, student_person_id) references public.school_people(school_id, person_id) on update cascade on delete restrict;
create index if not exists school_fee_structures_student on public.school_fee_structures(school_id, student_person_id) where student_person_id is not null;

/** The one rule for "does this student owe this fee". */
create or replace function private.fee_applies(p_fee_student text, p_fee_standard text, p_student text, p_standard text) returns boolean language sql immutable set search_path = '' as $$
 select case when p_fee_student is not null then p_fee_student = p_student else p_fee_standard in ('All Standards', p_standard) end $$;
revoke all on function private.fee_applies(text,text,text,text) from public, anon, authenticated;
select private.swap_in_function('public.collect_school_fee(text,jsonb)', 'if f.standard_name not in (''All Standards'', private.student_standard(st.details)) then raise exception ''% is not a fee of this student''''s standard''',
 'if not private.fee_applies(f.student_person_id, f.standard_name, st.person_id, private.student_standard(st.details)) then raise exception ''% is not a fee of this student''''s standard''');
select private.swap_in_function('public.collect_school_fee(text,jsonb)', 'and x.standard_name in (''All Standards'', private.student_standard(st.details))', 'and private.fee_applies(x.student_person_id, x.standard_name, st.person_id, private.student_standard(st.details))');
-- Reminders by SMS and WhatsApp, where the school uses them
select private.swap_in_function('public.sms_run_scheduled_automations()', 'and coalesce(nullif(sp.details->>''joining_standard'',''''), sp.details->>''standard'') = f.standard_name', 'and (f.student_person_id = sp.person_id or (f.student_person_id is null and coalesce(nullif(sp.details->>''joining_standard'',''''), sp.details->>''standard'') = f.standard_name))');
do $$ begin
 if to_regprocedure('public.whatsapp_run_scheduled_automations()') is not null then
  perform private.swap_in_function('public.whatsapp_run_scheduled_automations()', 'and p.details->>''joining_standard'' = f.standard_name', 'and (f.student_person_id = p.person_id or (f.student_person_id is null and p.details->>''joining_standard'' = f.standard_name))');
 end if;
end $$;

create table if not exists public.hostel_fee_plans (
 id uuid primary key default gen_random_uuid(), school_id text not null references public.school_tenants(school_id) on update cascade on delete cascade,
 academic_year text not null check (academic_year ~ '^\d{4}-\d{2}$'), name text not null check (length(btrim(name)) between 2 and 80), kind text not null check (kind in ('admission','monthly','mess','additional')),
 amount numeric(12,2) not null check (amount > 0 and amount <> 'NaN'), building_id uuid, room_type text, due_day smallint not null default 10 check (due_day between 1 and 28), is_active boolean not null default true, created_at timestamptz not null default now(),
 unique (school_id, id), foreign key (school_id, building_id) references public.hostel_buildings(school_id, id) on update cascade on delete cascade
);
create table if not exists public.hostel_concessions (
 id uuid primary key default gen_random_uuid(), school_id text not null, student_person_id text not null, kind text check (kind in ('admission','monthly','mess','additional')), percent numeric(5,2), amount numeric(12,2),
 reason text not null check (length(btrim(reason)) between 3 and 300), active boolean not null default true, created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(), ended_at timestamptz,
 check ((percent between 0.01 and 100 and amount is null) or (percent is null and amount > 0 and amount <> 'NaN')),
 foreign key (school_id, student_person_id) references public.school_people(school_id, person_id) on update cascade on delete cascade
);
create index if not exists hostel_concessions_student on public.hostel_concessions(school_id, student_person_id) where active;
-- What a Finance fee stands for. Amounts paid are never copied here.
create table if not exists public.hostel_fee_charges (
 id uuid primary key default gen_random_uuid(), school_id text not null, student_person_id text not null, building_id uuid not null, plan_id uuid, fee_structure_id uuid unique,
 academic_year text not null, kind text not null check (kind in ('admission','monthly','mess','additional')), period text not null default '', fee_name text not null,
 gross numeric(12,2) not null check (gross > 0), concession numeric(12,2) not null default 0 check (concession between 0 and gross), concession_reason text not null default '', due_date date not null,
 cancelled_at timestamptz, cancel_reason text not null default '', created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(),
 foreign key (school_id, student_person_id) references public.school_people(school_id, person_id) on update cascade on delete restrict,
 foreign key (school_id, building_id) references public.hostel_buildings(school_id, id) on update cascade on delete restrict,
 foreign key (school_id, plan_id) references public.hostel_fee_plans(school_id, id) on update cascade on delete restrict,
 foreign key (school_id, fee_structure_id) references public.school_fee_structures(school_id, id) on update cascade on delete restrict
);
create unique index if not exists hostel_fee_charges_once on public.hostel_fee_charges(plan_id, student_person_id, period) where plan_id is not null and cancelled_at is null;
create index if not exists hostel_fee_charges_school on public.hostel_fee_charges(school_id, academic_year, student_person_id);
do $$ declare t text; begin
 foreach t in array array['hostel_fee_plans','hostel_concessions','hostel_fee_charges'] loop
  execute format('alter table public.%I enable row level security', t); execute format('revoke all on public.%I from anon, authenticated', t); execute format('grant all on public.%I to service_role', t);
 end loop;
end $$;

/** Charges with what Finance has recorded for them. */
create or replace function private.hostel_ledger(p_school_id text) returns table(id uuid, student_id text, building_id uuid, plan_id uuid, fee_structure_id uuid, academic_year text, kind text, period text, fee_name text, gross numeric, concession numeric, concession_reason text, due_date date, created_at timestamptz, paid numeric, waived numeric, due numeric)
language sql stable security definer set search_path = '' as $$
 select c.id, c.student_person_id, c.building_id, c.plan_id, c.fee_structure_id, c.academic_year, c.kind, c.period, c.fee_name, c.gross, c.concession, c.concession_reason, coalesce(f.due_date, c.due_date), c.created_at, coalesce(p.s, 0), coalesce(d.s, 0), greatest(coalesce(f.amount, 0) - coalesce(p.s, 0) - coalesce(d.s, 0), 0)
 from public.hostel_fee_charges c left join public.school_fee_structures f on f.id = c.fee_structure_id
 left join lateral (select sum(x.paid_amount) s from public.school_fee_payments x where x.school_id = c.school_id and x.fee_structure_id = c.fee_structure_id and x.student_person_id = c.student_person_id) p on true
 left join lateral (select sum(x.discount_amount) s from public.school_fee_discounts x where x.school_id = c.school_id and x.fee_structure_id = c.fee_structure_id and x.student_person_id = c.student_person_id and x.status = 'approved') d on true
 where c.school_id = p_school_id and c.cancelled_at is null $$;
create or replace function private.hostel_payments(p_school_id text) returns table(id uuid, student_id text, building_id uuid, fee_name text, kind text, academic_year text, receipt text, receipt_id uuid, amount numeric, method text, paid_on date, created_at timestamptz) language sql stable security definer set search_path = '' as $$
 select p.id, p.student_person_id, c.building_id, c.fee_name, c.kind, c.academic_year, coalesce(r.receipt_number, p.receipt_number), p.receipt_id, p.paid_amount, p.payment_method, p.paid_on, p.created_at
 from public.hostel_fee_charges c join public.school_fee_payments p on p.school_id = c.school_id and p.fee_structure_id = c.fee_structure_id left join public.school_fee_receipts r on r.id = p.receipt_id where c.school_id = p_school_id $$;

create or replace function public.hostel_fees(p_school_id text, p_year text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v uuid[];
begin
 perform private.hostel_open(p_school_id, array['Hostel Fees']); v := private.hostel_scope(p_school_id);
 return jsonb_build_object(
  'plans', coalesce((select jsonb_agg(to_jsonb(p) - 'school_id' order by p.is_active desc, p.kind, p.name) from public.hostel_fee_plans p where p.school_id = p_school_id and p.academic_year = p_year), '[]'),
  'charges', coalesce((select jsonb_agg(to_jsonb(l) - 'student_id' || private.hostel_who(p_school_id, l.student_id) order by l.due_date desc, l.created_at desc) from private.hostel_ledger(p_school_id) l where l.academic_year = p_year and private.hostel_sees(v, l.building_id)), '[]'),
  'payments', coalesce((select jsonb_agg(to_jsonb(p) - 'student_id' || jsonb_build_object('student_id', p.student_id, 'student', private.hostel_name(p_school_id, p.student_id)) order by p.paid_on desc, p.created_at desc) from private.hostel_payments(p_school_id) p where p.academic_year = p_year and private.hostel_sees(v, p.building_id)), '[]'),
  'concessions', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'student_id', c.student_person_id, 'student', private.hostel_name(p_school_id, c.student_person_id), 'kind', c.kind, 'percent', c.percent, 'amount', c.amount, 'reason', c.reason, 'since', c.created_at) order by c.created_at desc) from public.hostel_concessions c join public.hostel_allocations a on a.school_id = c.school_id and a.student_person_id = c.student_person_id and a.status = 'active' where c.school_id = p_school_id and c.active and private.hostel_sees(v, a.building_id)), '[]'));
end; $$;
create or replace function public.hostel_save_plan(p_school_id text, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare v_id uuid := nullif(p->>'id','')::uuid; v_b uuid := nullif(p->>'building_id','')::uuid; v_amount numeric; o public.hostel_fee_plans;
begin
 perform private.hostel_act(p_school_id, array['fees'], v_b);
 if v_b is null and private.hostel_scope(p_school_id) is not null then raise exception 'Choose one of your buildings' using errcode = '42501'; end if;
 begin v_amount := round((p->>'amount')::numeric, 2); exception when others then raise exception 'Enter a valid amount'; end;
 if v_b is not null and not exists (select 1 from public.hostel_buildings where school_id = p_school_id and id = v_b) then raise exception 'Choose a building'; end if;
 if v_id is not null then
  select * into o from public.hostel_fee_plans where school_id = p_school_id and id = v_id; if o.id is null then raise exception 'This fee was not found'; end if; perform private.hostel_act(p_school_id, array['fees'], o.building_id);
  update public.hostel_fee_plans set name = private.hostel_text(p,'name',80), amount = v_amount, building_id = v_b, room_type = nullif(p->>'room_type',''), due_day = (p->>'due_day')::int, is_active = coalesce((p->>'is_active')::boolean, true) where id = o.id;
 else insert into public.hostel_fee_plans(school_id, academic_year, name, kind, amount, building_id, room_type, due_day) values (p_school_id, p->>'academic_year', private.hostel_text(p,'name',80), p->>'kind', v_amount, v_b, nullif(p->>'room_type',''), (p->>'due_day')::int); end if;
 perform private.hostel_log(p_school_id, 'fee_plan_saved', 'hostel_fee_plan', v_id::text, v_b, 'Hostel fee '||private.hostel_text(p,'name',80)||' was saved, Rs.'||trim(to_char(v_amount,'FM99999990.00')), jsonb_build_object('before', o.amount));
exception when check_violation or not_null_violation or invalid_text_representation then raise exception 'A fee needs a name, a kind, an amount and a due day from 1 to 28'; end; $$;
/** Puts one charge into Finance. Concessions of the student are taken off first. */
create or replace function private.hostel_charge(p_school_id text, a public.hostel_allocations, p_plan uuid, p_year text, p_kind text, p_period text, p_name text, p_amount numeric, p_due date) returns void language plpgsql security definer set search_path = '' as $$
declare v_off numeric; v_reason text; v uuid;
begin
 select least(p_amount, coalesce(sum(round(coalesce(c.amount, p_amount * c.percent / 100), 2)), 0)), coalesce(string_agg(c.reason, '; '), '') into v_off, v_reason from public.hostel_concessions c where c.school_id = p_school_id and c.student_person_id = a.student_person_id and c.active and (c.kind is null or c.kind = p_kind);
 if p_amount > v_off then
  insert into public.school_fee_structures(school_id, academic_year, standard_name, fee_name, amount, due_date, is_active, notes, created_by, student_person_id) values (p_school_id, p_year, 'Hostel', p_name, p_amount - v_off, p_due, true, 'Hostel fee', (select auth.uid()), a.student_person_id) returning id into v;
 end if;
 insert into public.hostel_fee_charges(school_id, student_person_id, building_id, plan_id, fee_structure_id, academic_year, kind, period, fee_name, gross, concession, concession_reason, due_date, created_by) values (p_school_id, a.student_person_id, a.building_id, p_plan, v, p_year, p_kind, p_period, p_name, p_amount, v_off, left(v_reason, 300), p_due, (select auth.uid()));
end; $$;
/** Charges a planned fee to everyone it applies to. Running it again only adds students who were missing. Monthly and mess fees need a month. */
create or replace function public.hostel_raise_fees(p_school_id text, p_plan uuid, p_month text default null) returns integer language plpgsql security definer set search_path = '' as $$
declare f public.hostel_fee_plans; a public.hostel_allocations; n integer := 0; v_first date; v_due date; v_name text; v uuid[] := private.hostel_scope(p_school_id); y integer;
begin
 select * into f from public.hostel_fee_plans where school_id = p_school_id and id = p_plan; perform private.hostel_act(p_school_id, array['fees'], f.building_id); perform private.hostel_lock(p_school_id);
 if f.id is null or not f.is_active then raise exception 'This fee is not in use'; end if;
 if f.kind in ('monthly','mess') then
  if coalesce(p_month,'') !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Choose a month'; end if;
  y := left(f.academic_year, 4)::int; if p_month < y||'-04' or p_month > (y + 1)||'-06' then raise exception 'This month is outside the academic year of the fee'; end if;
  v_first := (p_month||'-01')::date; v_due := v_first + (f.due_day - 1); v_name := f.name||', '||to_char(v_first, 'Mon YYYY');
 else p_month := case f.kind when 'admission' then 'once' else f.academic_year end; v_name := f.name; v_due := private.hostel_today() + f.due_day; end if;
 for a in select x.* from public.hostel_allocations x join public.hostel_rooms r on r.id = x.room_id where x.school_id = p_school_id and x.status = 'active' and private.hostel_sees(v, x.building_id) and (f.building_id is null or x.building_id = f.building_id) and (f.room_type is null or r.room_type = f.room_type)
   and (v_first is null or not exists (select 1 where (select min(q.joined_on) from public.hostel_allocations q where q.school_id = x.school_id and q.student_person_id = x.student_person_id) >= v_first + interval '1 month'))
   and not exists (select 1 from public.hostel_fee_charges c where c.plan_id = f.id and c.student_person_id = x.student_person_id and c.period = p_month and c.cancelled_at is null)
   and not (f.kind = 'admission' and exists (select 1 from public.hostel_fee_charges c where c.school_id = p_school_id and c.student_person_id = x.student_person_id and c.kind = 'admission' and c.academic_year = f.academic_year and c.cancelled_at is null)) loop
  perform private.hostel_charge(p_school_id, a, f.id, f.academic_year, f.kind, p_month, v_name, f.amount, v_due); n := n + 1;
 end loop;
 if n > 0 then perform private.hostel_log(p_school_id, 'fees_raised', 'hostel_fee_plan', f.id::text, f.building_id, v_name||' was charged to '||n||' students', jsonb_build_object('students', n, 'amount', f.amount)); end if;
 return n;
end; $$;
create or replace function public.hostel_add_charge(p_school_id text, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare a public.hostel_allocations; v_amount numeric; v_due date;
begin
 perform private.hostel_act(p_school_id, array['fees']); perform private.hostel_lock(p_school_id); a := private.hostel_resident(p_school_id, p->>'student_id');
 begin v_amount := round((p->>'amount')::numeric, 2); v_due := (p->>'due_date')::date; exception when others then raise exception 'Enter a valid amount and due date'; end;
 if v_amount is null or v_amount = 'NaN' or v_amount <= 0 or v_amount > 9999999 or v_due is null then raise exception 'Enter a valid amount and due date'; end if;
 if length(private.hostel_text(p,'name',80)) < 2 or coalesce(p->>'academic_year','') !~ '^\d{4}-\d{2}$' then raise exception 'Name the charge'; end if;
 perform private.hostel_charge(p_school_id, a, null, p->>'academic_year', 'additional', '', private.hostel_text(p,'name',80), v_amount, v_due);
 perform private.hostel_log(p_school_id, 'charge_added', 'hostel_fee_charge', a.student_person_id, a.building_id, private.hostel_text(p,'name',80)||' of Rs.'||trim(to_char(v_amount,'FM99999990.00'))||' was charged to '||private.hostel_name(p_school_id, a.student_person_id), jsonb_build_object('amount', v_amount, 'student', a.student_person_id));
end; $$;
create or replace function public.hostel_cancel_charge(p_school_id text, p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare c public.hostel_fee_charges;
begin
 select * into c from public.hostel_fee_charges where school_id = p_school_id and id = p_id and cancelled_at is null; perform private.hostel_act(p_school_id, array['fees'], c.building_id);
 if c.id is null then raise exception 'This charge was not found'; end if;
 if length(btrim(coalesce(p_reason,''))) < 3 then raise exception 'Give the reason'; end if;
 -- the same lock as collection, so a charge cannot be cancelled while it is being paid
 perform pg_advisory_xact_lock(hashtextextended('acadamix_fee:'||p_school_id, 0));
 if exists (select 1 from public.school_fee_payments where school_id = p_school_id and fee_structure_id = c.fee_structure_id) or exists (select 1 from public.school_fee_discounts where school_id = p_school_id and fee_structure_id = c.fee_structure_id and status = 'approved') then raise exception 'Money or a discount is recorded for this charge, so it stays'; end if;
 update public.school_fee_structures set is_active = false, updated_at = now() where id = c.fee_structure_id;
 update public.hostel_fee_charges set cancelled_at = now(), cancel_reason = left(btrim(p_reason), 300) where id = c.id;
 perform private.hostel_log(p_school_id, 'charge_cancelled', 'hostel_fee_charge', c.id::text, c.building_id, c.fee_name||' of '||private.hostel_name(p_school_id, c.student_person_id)||' was cancelled', jsonb_build_object('amount', c.gross - c.concession, 'student', c.student_person_id, 'reason', left(btrim(p_reason), 300)));
end; $$;
/** A lasting concession. It lowers charges made from now on. */
create or replace function public.hostel_save_concession(p_school_id text, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare a public.hostel_allocations; c public.hostel_concessions;
begin
 perform private.hostel_act(p_school_id, array['fees']);
 if nullif(p->>'end_id','') is not null then
  select * into c from public.hostel_concessions where school_id = p_school_id and id = (p->>'end_id')::uuid and active; if c.id is null then raise exception 'This concession was not found'; end if;
  a := private.hostel_resident(p_school_id, c.student_person_id); update public.hostel_concessions set active = false, ended_at = now() where id = c.id;
  perform private.hostel_log(p_school_id, 'concession_ended', 'hostel_concession', c.id::text, a.building_id, 'The concession of '||private.hostel_name(p_school_id, c.student_person_id)||' ended', jsonb_build_object('student', c.student_person_id)); return;
 end if;
 a := private.hostel_resident(p_school_id, p->>'student_id');
 insert into public.hostel_concessions(school_id, student_person_id, kind, percent, amount, reason, created_by) values (p_school_id, a.student_person_id, nullif(p->>'kind',''), nullif(p->>'percent','')::numeric, nullif(p->>'amount','')::numeric, private.hostel_text(p,'reason',300), (select auth.uid())) returning * into c;
 perform private.hostel_log(p_school_id, 'concession_given', 'hostel_concession', c.id::text, a.building_id, private.hostel_name(p_school_id, a.student_person_id)||' gets a concession of '||coalesce(trim_scale(c.percent)||'%', 'Rs.'||trim(to_char(c.amount,'FM99999990.00'))), jsonb_build_object('student', a.student_person_id, 'reason', c.reason));
exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then raise exception 'Enter a percentage up to 100 or an amount, and the reason'; end; $$;

-- ---------------------------------------------------------------------
-- Alerts. Rules over the school's own records; nothing is sent to an AI service.
-- ---------------------------------------------------------------------
create or replace function private.hostel_alerts(p_school_id text, v uuid[]) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c jsonb := private.hostel_config(p_school_id); on_ jsonb := c->'alerts'; o jsonb := '[]'; r record; d date := private.hostel_today(); clk text := to_char(now() at time zone 'Asia/Kolkata','HH24:MI');
begin
 if (on_->>'leave')::boolean then for r in select l.id, l.student_person_id, l.expected_return, l.contact_phone from public.hostel_leaves l where l.school_id = p_school_id and l.departed_at is not null and l.returned_at is null and l.expected_return < now() and private.hostel_sees(v, l.building_id) order by l.expected_return limit 20 loop
  o := o || jsonb_build_object('kind','leave','tone','red','page','Hostel Leave','title', private.hostel_name(p_school_id, r.student_person_id)||' is late from leave','text','Expected '||to_char(r.expected_return at time zone 'Asia/Kolkata','DD Mon, HH12:MI am')); end loop; end if;
 if (on_->>'capacity')::boolean then for r in select rm.room_number, b.name, rm.beds, rm.status, b.status bstatus, rm.room_type, count(a.id) n, (select (t->>'beds')::int from jsonb_array_elements(c->'room_types') t where t->>'name' = rm.room_type) cap from public.hostel_rooms rm join public.hostel_buildings b on b.id = rm.building_id left join public.hostel_allocations a on a.room_id = rm.id and a.status = 'active' where rm.school_id = p_school_id and private.hostel_sees(v, rm.building_id) group by rm.id, b.id loop
  if r.n > r.beds or r.beds > coalesce(r.cap, 0) then o := o || jsonb_build_object('kind','capacity','tone','red','page','Rooms & Beds','title','Room '||r.room_number||', '||r.name||' is over its capacity','text', case when r.n > r.beds then r.n||' students for '||r.beds||' beds' else r.beds||' beds, but a '||r.room_type||' room allows '||coalesce(r.cap, 0) end);
  elsif r.n > 0 and (r.status <> 'active' or r.bstatus <> 'active') then o := o || jsonb_build_object('kind','capacity','tone','amber','page','Rooms & Beds','title','Students live in room '||r.room_number||' during maintenance','text', r.name||', '||r.n||' students'); end if; end loop; end if;
 if (on_->>'attendance')::boolean then
  for r in select s.value->>'key' k, s.value->>'name' nm, b.name, count(*) n from jsonb_array_elements(c->'sessions') s join public.hostel_allocations a on a.school_id = p_school_id and a.status = 'active' and a.joined_on <= d join public.hostel_buildings b on b.id = a.building_id where s.value->>'time' < clk and private.hostel_sees(v, a.building_id)
    and not exists (select 1 from public.hostel_attendance m where m.school_id = p_school_id and m.building_id = a.building_id and m.on_date = d and m.session = s.value->>'key') group by 1, 2, 3 loop
   o := o || jsonb_build_object('kind','attendance','tone','amber','page','Hostel Attendance','title', r.nm||' attendance is not marked','text', r.name||', '||r.n||' students today'); end loop;
  for r in select m.student_person_id, count(distinct m.on_date) n from public.hostel_attendance m join public.hostel_allocations a on a.school_id = m.school_id and a.student_person_id = m.student_person_id and a.status = 'active' where m.school_id = p_school_id and m.status = 'absent' and m.on_date > d - 7 and private.hostel_sees(v, a.building_id) group by 1 having count(distinct m.on_date) >= (c->'attendance'->>'absent_days')::int order by 2 desc limit 20 loop
   o := o || jsonb_build_object('kind','attendance','tone','red','page','Hostel Attendance','title', private.hostel_name(p_school_id, r.student_person_id)||' was absent on '||r.n||' of the last 7 days','text','No approved leave covers these marks'); end loop;
 end if;
 if (on_->>'maintenance')::boolean then for r in select x.complaint_no, x.category, x.priority, x.due_at, b.name from public.hostel_complaints x join public.hostel_buildings b on b.id = x.building_id where x.school_id = p_school_id and x.status in ('pending','assigned','in_progress') and (x.due_at < now() or x.priority = 'urgent') and private.hostel_sees(v, x.building_id) order by x.due_at limit 20 loop
  o := o || jsonb_build_object('kind','maintenance','tone', case when r.due_at < now() then 'red' else 'amber' end,'page','Hostel Complaints','title', r.complaint_no||': '||r.category||case when r.due_at < now() then ' is overdue' else ' is urgent' end,'text', r.name||', due '||to_char(r.due_at at time zone 'Asia/Kolkata','DD Mon, HH12:MI am')); end loop; end if;
 if (on_->>'visitors')::boolean then for r in select x.visitor_name, x.student_person_id, x.entry_at from public.hostel_visitors x where x.school_id = p_school_id and x.status = 'inside' and (clk > c->'visitors'->>'to' or private.hostel_day(x.entry_at) < d) and private.hostel_sees(v, x.building_id) limit 20 loop
  o := o || jsonb_build_object('kind','visitors','tone','amber','page','Hostel Visitors','title', r.visitor_name||' is still inside after visiting hours','text','Visiting '||private.hostel_name(p_school_id, r.student_person_id)||' since '||to_char(r.entry_at at time zone 'Asia/Kolkata','DD Mon, HH12:MI am')); end loop; end if;
 if (on_->>'fees')::boolean and private.has_page(p_school_id, array['Hostel Fees']) then select count(distinct l.student_id) n, sum(l.due) s into r from private.hostel_ledger(p_school_id) l where l.due > 0 and l.due_date < d and private.hostel_sees(v, l.building_id);
  if r.n > 0 then o := o || jsonb_build_object('kind','fees','tone','amber','page','Hostel Fees','title','Hostel fees of '||r.n||case when r.n = 1 then ' student' else ' students' end||' are overdue','text','Rs.'||trim(to_char(r.s,'FM99,99,99,990.00'))||' in total'); end if; end if;
 if (on_->>'occupancy')::boolean then for r in select b.name, sum(rm.beds) beds, sum((select count(*) from public.hostel_allocations a where a.room_id = rm.id and a.status = 'active')) used from public.hostel_buildings b join public.hostel_rooms rm on rm.building_id = b.id and rm.status = 'active' where b.school_id = p_school_id and b.status = 'active' and private.hostel_sees(v, b.id) group by b.id loop
  if r.used >= r.beds * 0.95 then o := o || jsonb_build_object('kind','occupancy','tone','blue','page','Rooms & Beds','title', r.name||case when r.used >= r.beds then ' is full' else ' is almost full' end,'text', r.used||' of '||r.beds||' beds are taken');
  elsif r.used < r.beds * 0.4 and r.beds >= 10 then o := o || jsonb_build_object('kind','occupancy','tone','blue','page','Rooms & Beds','title', r.name||' has many free beds','text', r.used||' of '||r.beds||' beds are taken'); end if; end loop; end if;
 return o;
end; $$;

/** v is the list of buildings to include, null for all.
    Newest first: hostel actions from the audit log and hostel payments from Finance. */
create or replace function private.hostel_activity(p_school_id text, v uuid[], p_limit integer, p_student text default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_money boolean := private.has_page(p_school_id, array['Hostel Fees']);
begin
 return coalesce((select jsonb_agg(jsonb_build_object('kind', q.kind, 'text', q.text, 'at', q.at) order by q.at desc) from (
  select * from ((select l.action kind, l.details->>'text' as text, l.created_at at from public.school_audit_logs l where l.school_id = p_school_id and l.module = 'Hostel' and l.details ? 'text' and (p_student is null or l.details->>'student' = p_student)
     and (v is null or (l.details->>'building_id')::uuid = any(v)) and (v_money or l.action !~ 'hostel\.(fee|charge|concession|expense)') order by l.created_at desc limit p_limit)
   union all (select 'hostel.payment', private.hostel_name(p_school_id, p.student_id)||' paid Rs.'||trim(to_char(p.amount,'FM99999990.00'))||' for '||p.fee_name, p.created_at from private.hostel_payments(p_school_id) p where v_money and private.hostel_sees(v, p.building_id) and (p_student is null or p.student_id = p_student) order by p.created_at desc limit p_limit)) u order by at desc limit p_limit) q), '[]');
end; $$;

create or replace function public.hostel_overview(p_school_id text, p_building uuid default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v uuid[]; d date := private.hostel_today(); v_money boolean := private.has_page(p_school_id, array['Hostel Fees']);
begin
 -- one building is the dashboard on the Hostel Buildings page
 perform private.hostel_open(p_school_id, case when p_building is null then array['Hostel Overview'] else array['Hostel Overview','Hostel Buildings'] end); v := private.hostel_scope(p_school_id);
 if p_building is not null then if not private.hostel_sees(v, p_building) then raise exception 'This building is not assigned to you' using errcode = '42501'; end if; v := array[p_building]; end if;
 return jsonb_build_object(
  'on_leave', (select count(*) from public.hostel_leaves l where l.school_id = p_school_id and l.departed_at is not null and l.returned_at is null and private.hostel_sees(v, l.building_id)),
  'leave_waiting', (select count(*) from public.hostel_leaves l where l.school_id = p_school_id and l.status in ('pending','reviewed') and private.hostel_sees(v, l.building_id)),
  'complaints', (select jsonb_build_object('open', count(*), 'overdue', count(*) filter (where due_at < now())) from public.hostel_complaints x where x.school_id = p_school_id and x.status in ('pending','assigned','in_progress') and private.hostel_sees(v, x.building_id)),
  'visitors', (select jsonb_build_object('waiting', count(*) filter (where status = 'pending'), 'inside', count(*) filter (where status = 'inside')) from public.hostel_visitors x where x.school_id = p_school_id and private.hostel_sees(v, x.building_id)),
  'fees', case when v_money then (select jsonb_build_object('due', coalesce(sum(due), 0), 'students', count(distinct student_id) filter (where due > 0)) from private.hostel_ledger(p_school_id) l where private.hostel_sees(v, l.building_id)) end,
  'collection', case when v_money then (select jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'), 'amount', coalesce((select sum(p.amount) from private.hostel_payments(p_school_id) p where p.paid_on >= m and p.paid_on < m + interval '1 month' and private.hostel_sees(v, p.building_id)), 0)) order by m) from generate_series(date_trunc('month', d::timestamp) - interval '5 months', date_trunc('month', d::timestamp), interval '1 month') m) end,
  'attendance', coalesce((select jsonb_agg(to_jsonb(x) order by x.date) from (select on_date date, count(*) filter (where status = 'present') present, count(*) filter (where status = 'absent') absent, count(*) filter (where status in ('leave','permission')) away from public.hostel_attendance where school_id = p_school_id and on_date > d - 14 and private.hostel_sees(v, building_id) group by 1) x), '[]'),
  'absent', coalesce((select jsonb_agg(private.hostel_who(p_school_id, m.student_person_id) || jsonb_build_object('session', m.session, 'building_id', m.building_id, 'note', m.note, 'at', m.marked_at) order by m.marked_at desc) from public.hostel_attendance m where m.school_id = p_school_id and m.on_date = d and m.status = 'absent' and private.hostel_sees(v, m.building_id)), '[]'),
  'alerts', private.hostel_alerts(p_school_id, v), 'activity', private.hostel_activity(p_school_id, v, 40));
end; $$;

/** Everything the hostel knows about one student. */
create or replace function public.hostel_student(p_school_id text, p_student text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.school_people; v uuid[]; v_last public.hostel_allocations;
begin
 perform private.hostel_open(p_school_id, array['Hostel Allocation','Rooms & Beds','Hostel Attendance','Hostel Leave','Hostel Fees']); v := private.hostel_scope(p_school_id);
 select * into v_last from public.hostel_allocations where school_id = p_school_id and student_person_id = p_student order by (status = 'active') desc, joined_on desc, created_at desc limit 1;
 if v_last.id is null or not private.hostel_sees(v, v_last.building_id) then raise exception 'This student is not in one of your buildings' using errcode = '42501'; end if;
 select * into s from public.school_people where school_id = p_school_id and person_id = p_student;
 return private.hostel_student_json(s, private.has_page(p_school_id, array['Hostel Allocation','Hostel Leave','Hostel Attendance'])) || jsonb_build_object(
  'stays', (select jsonb_agg(jsonb_build_object('id', a.id, 'building', b.name, 'room', r.room_number, 'bed', a.bed_number, 'joined_on', a.joined_on, 'left_on', a.left_on, 'status', a.status, 'end_reason', a.end_reason, 'year', a.academic_year) order by a.joined_on desc, a.created_at desc) from public.hostel_allocations a join public.hostel_buildings b on b.id = a.building_id join public.hostel_rooms r on r.id = a.room_id where a.school_id = p_school_id and a.student_person_id = p_student),
  'attendance', (select jsonb_build_object('present', count(*) filter (where status='present'), 'absent', count(*) filter (where status='absent'), 'leave', count(*) filter (where status='leave'), 'permission', count(*) filter (where status='permission')) from public.hostel_attendance where school_id = p_school_id and student_person_id = p_student and on_date > private.hostel_today() - 30),
  'leaves', coalesce((select jsonb_agg(jsonb_build_object('leave_no', l.leave_no, 'type', l.leave_type, 'from_date', l.from_date, 'to_date', l.to_date, 'status', l.status, 'departed_at', l.departed_at, 'returned_at', l.returned_at) order by l.from_date desc) from public.hostel_leaves l where l.school_id = p_school_id and l.student_person_id = p_student), '[]'),
  'food', (select jsonb_build_object('diet', f.diet, 'allergies', f.allergies) from public.hostel_food_preferences f where f.school_id = p_school_id and f.student_person_id = p_student),
  'fees', case when private.has_page(p_school_id, array['Hostel Fees']) then (select jsonb_build_object('charged', coalesce(sum(gross - concession), 0), 'paid', coalesce(sum(paid), 0), 'due', coalesce(sum(due), 0)) from private.hostel_ledger(p_school_id) where student_id = p_student) end,
  'activity', private.hostel_activity(p_school_id, v, 25, p_student));
end; $$;

-- ---------------------------------------------------------------------
-- Reports: {head, rows}. The same rows make the screen, the print, PDF, Excel and CSV.
-- ---------------------------------------------------------------------
create or replace function public.hostel_report(p_school_id text, p_kind text, f jsonb default '{}') returns jsonb language plpgsql security definer set search_path = '' as $$
declare v uuid[]; a date; b date; bl uuid := nullif(f->>'building_id','')::uuid; rm uuid := nullif(f->>'room_id','')::uuid; yr text := coalesce(f->>'year',''); h text[]; o jsonb;
begin
 perform private.hostel_open(p_school_id, array['Hostel Reports']); v := private.hostel_scope(p_school_id);
 if p_kind in ('fee_collection','pending_fees') and not private.has_page(p_school_id, array['Hostel Fees']) then raise exception 'Fee reports need the Hostel Fees page' using errcode = '42501'; end if;
 if p_kind = 'mess_expenses' and not private.has_page(p_school_id, array['Food & Mess']) then raise exception 'This report needs the Food & Mess page' using errcode = '42501'; end if;
 if bl is not null then if not private.hostel_sees(v, bl) then raise exception 'This building is not assigned to you' using errcode = '42501'; end if; v := array[bl]; end if;
 begin a := coalesce(nullif(f->>'from','')::date, private.hostel_today() - 30); b := coalesce(nullif(f->>'to','')::date, private.hostel_today()); exception when others then raise exception 'Enter valid dates'; end;
 if b < a or b - a > 800 then raise exception 'Choose up to 800 days, the first before the last'; end if;
 case p_kind
 when 'occupancy' then h := array['Building','Code','Type','Status','Rooms','Beds','Occupied','Free','Closed for maintenance','Occupancy %'];
  select jsonb_agg(jsonb_build_array(q.name, q.code, initcap(q.hostel_type), initcap(q.status), q.rooms, q.beds, q.used, greatest(q.usable - q.used_usable, 0), q.beds - q.usable, case when q.beds > 0 then round(100.0 * q.used / q.beds, 1) else 0 end) order by q.name) into o from (
   select g.name, g.code, g.hostel_type, g.status, count(r.id) rooms, coalesce(sum(r.beds),0) beds, coalesce(sum(u.n),0) used, coalesce(sum(r.beds) filter (where r.status='active' and g.status='active'),0) usable, coalesce(sum(u.n) filter (where r.status='active' and g.status='active'),0) used_usable
   from public.hostel_buildings g left join public.hostel_rooms r on r.building_id = g.id left join lateral (select count(*) n from public.hostel_allocations x where x.room_id = r.id and x.status='active') u on true where g.school_id = p_school_id and private.hostel_sees(v, g.id) group by g.id) q;
 when 'availability' then h := array['Building','Floor','Room','Category','Beds','Occupied','Free','Status','Facilities'];
  select jsonb_agg(jsonb_build_array(g.name, case r.floor when 0 then 'Ground' else r.floor::text end, r.room_number, r.room_type, r.beds, u.n, case when r.status='active' and g.status='active' then r.beds - u.n else 0 end, case when r.status<>'active' or g.status<>'active' then 'Maintenance' when u.n >= r.beds then 'Full' when u.n = 0 then 'Empty' else 'Available' end, array_to_string(r.facilities, ', ')) order by g.name, r.floor, length(r.room_number), r.room_number) into o
  from public.hostel_rooms r join public.hostel_buildings g on g.id = r.building_id left join lateral (select count(*) n from public.hostel_allocations x where x.room_id = r.id and x.status='active') u on true where r.school_id = p_school_id and private.hostel_sees(v, g.id) and (rm is null or r.id = rm);
 when 'allocation' then h := array['Admission no.','Student','Class','Building','Room','Bed','Academic year','Joined','Left','Status'];
  select jsonb_agg(jsonb_build_array(coalesce(nullif(s.details->>'admission_number',''), s.person_id), s.full_name, btrim(private.student_standard(s.details)||' '||coalesce(s.details->>'section','')), g.name, r.room_number, x.bed_number, x.academic_year, to_char(x.joined_on,'DD-MM-YYYY'), to_char(x.left_on,'DD-MM-YYYY'), case x.status when 'active' then 'Living here' when 'transferred' then 'Moved' else 'Left' end) order by g.name, length(r.room_number), r.room_number, x.bed_number, x.joined_on) into o
  from public.hostel_allocations x join public.school_people s on s.school_id = x.school_id and s.person_id = x.student_person_id join public.hostel_buildings g on g.id = x.building_id join public.hostel_rooms r on r.id = x.room_id
  where x.school_id = p_school_id and private.hostel_sees(v, g.id) and (rm is null or r.id = rm) and (yr = '' or x.academic_year = yr) and x.joined_on <= b and coalesce(x.left_on,'infinity') >= a;
 when 'attendance' then h := array['Admission no.','Student','Class','Building','Room','Present','Absent','On leave','Permission','Present %'];
  select jsonb_agg(jsonb_build_array(q.adm, q.full_name, q.class, q.bname, q.room, q.p, q.ab, q.l, q.pe, case when q.p + q.ab > 0 then round(100.0 * q.p / (q.p + q.ab), 1) else 0 end) order by q.bname, length(q.room), q.room, q.full_name) into o from (
   select coalesce(nullif(s.details->>'admission_number',''), s.person_id) adm, s.full_name, btrim(private.student_standard(s.details)||' '||coalesce(s.details->>'section','')) as class, g.name bname, r.room_number room, count(*) filter (where m.status='present') p, count(*) filter (where m.status='absent') ab, count(*) filter (where m.status='leave') l, count(*) filter (where m.status='permission') pe
   from public.hostel_attendance m join public.school_people s on s.school_id = m.school_id and s.person_id = m.student_person_id join public.hostel_buildings g on g.id = m.building_id join public.hostel_rooms r on r.id = m.room_id where m.school_id = p_school_id and m.on_date between a and b and private.hostel_sees(v, g.id) and (rm is null or r.id = rm) group by s.id, g.id, r.id) q;
 when 'leaves' then h := array['Leave no.','Student','Building','Type','From','To','Destination','Status','Went out','Came back'];
  select jsonb_agg(jsonb_build_array(x.leave_no, private.hostel_name(p_school_id, x.student_person_id), g.name, x.leave_type, to_char(x.from_date,'DD-MM-YYYY'), to_char(x.to_date,'DD-MM-YYYY'), x.destination, initcap(x.status), to_char(x.departed_at at time zone 'Asia/Kolkata','DD-MM-YYYY HH24:MI'), to_char(x.returned_at at time zone 'Asia/Kolkata','DD-MM-YYYY HH24:MI')) order by x.from_date desc) into o
  from public.hostel_leaves x join public.hostel_buildings g on g.id = x.building_id where x.school_id = p_school_id and x.from_date <= b and x.to_date >= a and private.hostel_sees(v, g.id) and (rm is null or (private.hostel_who(p_school_id, x.student_person_id, x.to_date)->>'room_id')::uuid = rm);
 when 'visitors' then h := array['Date','Visitor','Mobile','Relationship','Student','Purpose','ID checked','Entry','Exit','Status'];
  select jsonb_agg(jsonb_build_array(to_char(x.created_at at time zone 'Asia/Kolkata','DD-MM-YYYY'), x.visitor_name, x.mobile, x.relationship, private.hostel_name(p_school_id, x.student_person_id), x.purpose, case when x.id_verified then 'Yes' else 'No' end, to_char(x.entry_at at time zone 'Asia/Kolkata','HH24:MI'), to_char(x.exit_at at time zone 'Asia/Kolkata','HH24:MI'), initcap(x.status)) order by x.created_at desc) into o
  from public.hostel_visitors x where x.school_id = p_school_id and private.hostel_day(x.created_at) between a and b and private.hostel_sees(v, x.building_id) and (rm is null or (private.hostel_who(p_school_id, x.student_person_id, private.hostel_day(x.created_at))->>'room_id')::uuid = rm);
 when 'fee_collection' then h := array['Date','Receipt','Student','Building','Fee','Method','Amount'];
  select jsonb_agg(jsonb_build_array(to_char(p.paid_on,'DD-MM-YYYY'), p.receipt, private.hostel_name(p_school_id, p.student_id), g.name, p.fee_name, p.method, p.amount) order by p.paid_on desc, p.created_at desc) into o from private.hostel_payments(p_school_id) p join public.hostel_buildings g on g.id = p.building_id where p.paid_on between a and b and private.hostel_sees(v, g.id) and (yr = '' or p.academic_year = yr) and (rm is null or (private.hostel_who(p_school_id, p.student_id)->>'room_id')::uuid = rm);
 when 'pending_fees' then h := array['Student','Class','Building','Room','Fee','Due date','Charged','Concession and discount','Paid','Pending'];
  select jsonb_agg(jsonb_build_array(w.j->>'student', btrim((w.j->>'standard')||' '||(w.j->>'section')), g.name, w.j->>'room', l.fee_name, to_char(l.due_date,'DD-MM-YYYY'), l.gross, l.concession + l.waived, l.paid, l.due) order by l.due_date, w.j->>'student') into o from private.hostel_ledger(p_school_id) l join public.hostel_buildings g on g.id = l.building_id cross join lateral (select private.hostel_who(p_school_id, l.student_id) j) w
  where l.due > 0 and l.due_date <= greatest(b, a) and private.hostel_sees(v, g.id) and (yr = '' or l.academic_year = yr) and (rm is null or (w.j->>'room_id')::uuid = rm);
 when 'mess_expenses' then h := array['Date','Category','Description','Vendor','Bill no.','Building','Amount'];
  select jsonb_agg(jsonb_build_array(to_char(x.on_date,'DD-MM-YYYY'), x.category, x.description, x.vendor, x.bill_no, coalesce(g.name,'All'), x.amount) order by x.on_date desc) into o from public.hostel_mess_expenses x left join public.hostel_buildings g on g.id = x.building_id where x.school_id = p_school_id and x.on_date between a and b and x.cancelled_at is null and ((x.building_id is null and bl is null) or private.hostel_sees(v, x.building_id));
 when 'complaints' then h := array['Complaint','Reported','Building','Room','Category','Priority','Status','Assigned to','Closed','Hours open'];
  select jsonb_agg(jsonb_build_array(x.complaint_no, to_char(x.created_at at time zone 'Asia/Kolkata','DD-MM-YYYY'), g.name, r.room_number, x.category, initcap(x.priority), initcap(replace(x.status,'_',' ')), private.hostel_name(p_school_id, x.assigned_person_id), to_char(x.resolved_at at time zone 'Asia/Kolkata','DD-MM-YYYY'), round(extract(epoch from coalesce(x.resolved_at, now()) - x.created_at) / 3600)) order by x.created_at desc) into o
  from public.hostel_complaints x join public.hostel_buildings g on g.id = x.building_id left join public.hostel_rooms r on r.id = x.room_id where x.school_id = p_school_id and private.hostel_day(x.created_at) between a and b and private.hostel_sees(v, g.id) and (rm is null or x.room_id = rm);
 when 'movement' then h := array['Date and time','Student','Movement','Building','Details'];
  select jsonb_agg(jsonb_build_array(to_char(q.at at time zone 'Asia/Kolkata','DD-MM-YYYY HH24:MI'), private.hostel_name(p_school_id, q.st), q.what, g.name, q.more) order by q.at desc) into o from (
   select x.departed_at at, x.student_person_id st, 'Went out on leave' what, x.building_id bid, x.leave_no||', '||x.destination more from public.hostel_leaves x where x.school_id = p_school_id and x.departed_at is not null
   union all select x.returned_at, x.student_person_id, 'Came back from leave', x.building_id, x.leave_no||case when x.returned_at > x.expected_return then ', late' else '' end from public.hostel_leaves x where x.school_id = p_school_id and x.returned_at is not null
   union all select x.joined_on::timestamp at time zone 'Asia/Kolkata', x.student_person_id, case when x.previous_id is null then 'Joined the hostel' else 'Moved to another bed' end, x.building_id, 'Room '||r.room_number||', bed '||x.bed_number from public.hostel_allocations x join public.hostel_rooms r on r.id = x.room_id where x.school_id = p_school_id
   union all select x.left_on::timestamp at time zone 'Asia/Kolkata', x.student_person_id, 'Left the hostel', x.building_id, x.end_reason from public.hostel_allocations x where x.school_id = p_school_id and x.status = 'left') q join public.hostel_buildings g on g.id = q.bid
  where private.hostel_day(q.at) between a and b and private.hostel_sees(v, g.id) and (rm is null or (private.hostel_who(p_school_id, q.st, private.hostel_day(q.at))->>'room_id')::uuid = rm);
 else raise exception 'Unknown report'; end case;
 return jsonb_build_object('head', to_jsonb(h), 'rows', coalesce(o, '[]'));
end; $$;

-- ---------------------------------------------------------------------
-- Who may call what: every helper stays inside the database, every hostel_* function is for signed-in users
-- ---------------------------------------------------------------------
do $$ declare r record; begin
 for r in select p.oid::regprocedure fn, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.proname like 'hostel\_%' and n.nspname in ('public','private') loop
  execute format('revoke all on function %s from public, anon, authenticated', r.fn);
  if r.nspname = 'public' then execute format('grant execute on function %s to authenticated', r.fn); end if;
 end loop;
 -- storage policies run as the signed-in user
 grant execute on function private.hostel_file_page(text), private.hostel_file_seen(text), private.hostel_photo_seen(text,text) to authenticated;
end $$;
commit;
