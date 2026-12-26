-- How RADX collects subscription payments: two switches for the Super Owner.
--   payment_gateway_enabled  schools can pay online (Razorpay, once its keys are set)
--   manual_payment_enabled   schools can pay by bank transfer, UPI, cheque or cash, and RADX records the payment
-- Both start on, which is how it worked before. Safe to run twice.
-- Switching a method off stops NEW payments only. Money already paid online is still confirmed and applied, and refunds still work.
-- Storage invoices are not affected: they have no online payment, so RADX must always be able to record them.
alter table public.subscription_settings add column if not exists payment_gateway_enabled boolean not null default true;
alter table public.subscription_settings add column if not exists manual_payment_enabled boolean not null default true;
alter table public.subscription_settings add column if not exists manual_payment_details text not null default '' check (length(manual_payment_details) <= 600);

-- Adds one piece to a live function without repeating the whole function. Every phrase is on one line, so line ends do not matter.
create or replace function pg_temp.edit_function(p_name text, p_old text, p_new text) returns void language plpgsql as $edit$
declare f record; v_def text; v_found integer := 0;
begin
 for f in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = p_name loop
  v_found := v_found + 1; v_def := pg_get_functiondef(f.oid);
  if position(p_new in v_def) > 0 then continue; end if;
  if (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old) <> 1 then raise exception 'public.% does not look as expected. Nothing was changed.', p_name; end if;
  execute replace(v_def, p_old, p_new);
 end loop;
 if v_found <> 1 then raise exception 'public.% was not found once. Nothing was changed.', p_name; end if;
end; $edit$;

-- 1. Only the Super Owner may change how money is collected
select pg_temp.edit_function('cc_sub_settings_update', 'n := jsonb_populate_record(s, p_params);',
 'n := jsonb_populate_record(s, p_params); if p_params ?| array[''payment_gateway_enabled'',''manual_payment_enabled'',''manual_payment_details''] and v.role_code <> ''super_owner'' then raise exception ''forbidden:Only the Super Owner can change how schools pay'' using errcode = ''42501''; end if;');
select pg_temp.edit_function('cc_sub_settings_update', 'update public.subscription_settings set trial_enabled = n.trial_enabled,',
 'update public.subscription_settings set payment_gateway_enabled = n.payment_gateway_enabled, manual_payment_enabled = n.manual_payment_enabled, manual_payment_details = btrim(n.manual_payment_details), trial_enabled = n.trial_enabled,');

-- 2. No new online payment while the gateway is off, whatever the browser sends
select pg_temp.edit_function('sub_internal_create_attempt', 'select * into cfg from public.subscription_settings where id;',
 'select * into cfg from public.subscription_settings where id; if not cfg.payment_gateway_enabled then raise exception ''Online payment is switched off. Contact RADX to pay.''; end if;');

-- 3. No recorded payment for a plan while manual payment is off
select pg_temp.edit_function('cc_sub_school_action', 'elsif p_action = ''record_payment'' then',
 'elsif p_action = ''record_payment'' and not cfg.manual_payment_enabled then raise exception ''Manual payment is switched off. The Super Owner can switch it on under Subscriptions, Payments.''; elsif p_action = ''record_payment'' then');

-- 4. The school Admin sees what is on. Payment details go to a signed-in school Admin only, never to the public price list.
select pg_temp.edit_function('get_published_plans', '''gst_enabled'', (select gst_enabled from public.subscription_settings where id)',
 '''gst_enabled'', (select gst_enabled from public.subscription_settings where id), ''payment_methods'', case when p_school_id is not null then (select jsonb_build_object(''gateway'', payment_gateway_enabled, ''manual'', manual_payment_enabled, ''details'', case when manual_payment_enabled then manual_payment_details else '''' end) from public.subscription_settings where id) end');

notify pgrst, 'reload schema';
