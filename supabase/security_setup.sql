-- AI Trading Engine: secure registration, approval and owner controls
-- Run this complete script once in Supabase SQL Editor.
begin;

-- Confirm the existing owner profile remains approved/admin.
update public.user_profiles
set account_status = 'approved', is_admin = true
where id = '5d45495d-d980-4003-9d6e-6681b326b5a7'::uuid
  and exists (select 1 from auth.users u where u.id = '5d45495d-d980-4003-9d6e-6681b326b5a7'::uuid);

-- Ensure the global access switch exists and starts OFF.
insert into public.trading_access (id, enabled)
select 1, false
where not exists (select 1 from public.trading_access where id = 1);

-- New Auth registrations automatically get a pending, non-admin profile.
create or replace function public.handle_new_engine_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.user_profiles (id, email, account_status, is_admin)
  values (new.id, new.email, 'pending', false)
  on conflict (id) do update
    set email = excluded.email;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_engine_profile on auth.users;
create trigger on_auth_user_created_engine_profile
after insert on auth.users
for each row execute function public.handle_new_engine_user();

-- Security-definer helpers avoid recursive profile-table RLS checks.
create or replace function public.engine_is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.user_profiles p
    where p.id = (select auth.uid()) and p.is_admin = true
      and p.account_status = 'approved'
  );
$$;

create or replace function public.engine_has_access()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.engine_is_admin()
    or (
      exists (
        select 1 from public.user_profiles p
        where p.id = (select auth.uid()) and p.account_status = 'approved'
      )
      and exists (
        select 1 from public.trading_access a
        where a.id = 1 and a.enabled = true
      )
    );
$$;

revoke all on function public.engine_is_admin() from public;
revoke all on function public.engine_has_access() from public;
grant execute on function public.engine_is_admin() to authenticated;
grant execute on function public.engine_has_access() to authenticated;

alter table public.user_profiles enable row level security;
alter table public.trading_access enable row level security;

drop policy if exists "Users read own profile" on public.user_profiles;
drop policy if exists "Admins read all profiles" on public.user_profiles;
drop policy if exists "Admins manage profiles" on public.user_profiles;
drop policy if exists "Approved users can check trading access" on public.trading_access;
drop policy if exists "Admins manage trading access" on public.trading_access;

create policy "Users read own profile or admins read all"
on public.user_profiles for select to authenticated
using (id = (select auth.uid()) or public.engine_is_admin());

-- Only an already-authorized admin can approve accounts or change roles.
create policy "Admins update profiles"
on public.user_profiles for update to authenticated
using (public.engine_is_admin())
with check (public.engine_is_admin());

-- Users can read the access switch only when approved; owner/admin can always read.
create policy "Approved users check trading access"
on public.trading_access for select to authenticated
using (public.engine_has_access());

-- Only owner/admin can enable or disable global access.
create policy "Admins update trading access"
on public.trading_access for update to authenticated
using (public.engine_is_admin())
with check (public.engine_is_admin());

commit;
