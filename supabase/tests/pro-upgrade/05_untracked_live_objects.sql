-- Two tables that exist in the live project but were never written to a migration file. Columns and rules copied from the live catalog.
create schema if not exists private;
create table private.company_admin_members(user_id uuid primary key references auth.users(id) on delete cascade, role text not null default 'operator' check (role in ('owner','admin','operator','support_readonly')), status text not null default 'invited' check (status in ('invited','active','disabled')), created_at timestamptz not null default now(), updated_at timestamptz not null default now());
