-- Fee receipt format chosen by the school's Admin, and an audit line for every printed or downloaded receipt.
-- Adds one table and two functions. No payment, receipt or signature is touched.
begin;

create table if not exists public.school_receipt_settings (
 school_id text primary key references public.school_tenants(school_id) on update cascade on delete cascade,
 settings jsonb not null check (jsonb_typeof(settings) = 'object' and pg_column_size(settings) < 8000),
 updated_by uuid references auth.users(id) on delete set null,
 updated_at timestamptz not null default now()
);
alter table public.school_receipt_settings enable row level security;
revoke all on public.school_receipt_settings from anon, authenticated;
grant select on public.school_receipt_settings to authenticated;
grant all on public.school_receipt_settings to service_role;
drop policy if exists "Finance users read" on public.school_receipt_settings;
create policy "Finance users read" on public.school_receipt_settings for select to authenticated using (private.has_page(school_id, '{Finance,Fees}'));
drop policy if exists radx_block_suspended_school on public.school_receipt_settings;
create policy radx_block_suspended_school on public.school_receipt_settings as restrictive for all to authenticated using (not private.school_is_suspended(school_id)) with check (not private.school_is_suspended(school_id));

create or replace function public.save_receipt_settings(p_school_id text, p_settings jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
 if not private.is_school_admin(p_school_id) or private.school_is_suspended(p_school_id) then raise exception 'Only the school Admin can change the receipt format' using errcode = '42501'; end if;
 if p_settings is null or jsonb_typeof(p_settings) <> 'object' or length(p_settings::text) > 4000
  or coalesce(p_settings#>>'{paper,id}','') not in ('a4','a5','a6','t80','t58','custom') then raise exception 'This receipt format is not valid'; end if;
 insert into public.school_receipt_settings(school_id, settings, updated_by) values (p_school_id, p_settings, (select auth.uid()))
  on conflict (school_id) do update set settings = excluded.settings, updated_by = excluded.updated_by, updated_at = now();
 perform private.write_audit(p_school_id, 'fee.receipt_format_changed', 'Finance', 'receipt_settings', p_school_id, jsonb_build_object('paper', p_settings#>>'{paper,id}'));
end; $$;

/** Links a print or download to the saved payment. The number written is read from the record, never taken from the screen. */
create or replace function public.log_fee_receipt_output(p_school_id text, p_record_id uuid, p_action text, p_paper text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_number text;
begin
 if not private.has_page(p_school_id, array['Finance','Fees']) then raise exception 'You cannot open the receipts of this school' using errcode = '42501'; end if;
 if p_action is null or p_action not in ('print','pdf','share','save') then raise exception 'Unknown action'; end if;
 select receipt_number into v_number from public.school_fee_receipts where school_id = p_school_id and id = p_record_id;
 if v_number is null then select receipt_number into v_number from public.school_fee_payments where school_id = p_school_id and id = p_record_id; end if;
 if v_number is null then raise exception 'Receipt not found'; end if;
 perform private.write_audit(p_school_id, 'fee.receipt_output', 'Finance', 'fee_receipt', p_record_id::text, jsonb_build_object('receipt', v_number, 'action', p_action, 'paper', left(coalesce(p_paper,''),40)));
end; $$;

do $$ declare f text; begin
 foreach f in array array['save_receipt_settings(text,jsonb)','log_fee_receipt_output(text,uuid,text,text)'] loop
  execute 'revoke all on function public.'||f||' from public, anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;

commit;
