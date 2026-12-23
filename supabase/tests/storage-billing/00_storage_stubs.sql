-- The real review function (the shared stand-in is shorter), and constraints the storage requests rely on. NOT a migration.
create or replace function public.review_subscription_request(p_request_id uuid, p_decision text, p_note text default null) returns public.school_subscription_requests
language plpgsql security definer set search_path = '' as $$ declare v public.school_subscription_requests; begin
 if not private.is_company_admin() then raise exception 'Only authorised Acadamix reviewers can review this request'; end if;
 select * into v from public.school_subscription_requests where id = p_request_id for update;
 if v.status <> 'pending' then raise exception 'This request is already closed'; end if;
 if p_decision = 'approved' and v.request_type = 'storage_upgrade' then update public.school_tenants set storage_extra_bytes = storage_extra_bytes + coalesce(v.extra_bytes,0) where school_id = v.school_id; end if;
 update public.school_subscription_requests set status = p_decision, reviewer_note = p_note, reviewed_by = auth.uid(), reviewed_at = now() where id = p_request_id returning * into v; return v;
end; $$;
create unique index school_subscription_requests_one_pending_idx on public.school_subscription_requests(school_id, request_type) where status = 'pending';
