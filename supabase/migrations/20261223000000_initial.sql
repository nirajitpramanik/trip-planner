create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table public.family_spaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  created_at timestamptz not null default now()
);
create table public.family_members (
  family_id uuid not null references public.family_spaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('admin','editor','viewer')),
  display_name text,
  email text,
  joined_at timestamptz not null default now(),
  primary key (family_id, user_id)
);
create index family_members_user_idx on public.family_members(user_id);
create table public.trips (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.family_spaces(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 120),
  destination text not null check (length(trim(destination)) between 1 and 160),
  start_date date not null,
  end_date date not null,
  time_zone text not null default 'UTC',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint trip_dates_valid check (end_date >= start_date and end_date <= start_date + 369)
);
create index trips_family_idx on public.trips(family_id);
create table public.itinerary_items (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  kind text not null check (kind in ('flight','train','transport','lodging','activity','note')),
  title text not null check (length(trim(title)) between 1 and 160),
  start_at timestamptz,
  end_at timestamptz,
  start_time_zone text,
  end_time_zone text,
  location text,
  end_location text,
  confirmation text,
  link text,
  notes text,
  day_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint item_times_valid check (end_at is null or start_at is not null and end_at >= start_at),
  constraint item_shape_valid check ((kind = 'note' and day_date is not null and start_at is null and end_at is null) or (kind <> 'note' and start_at is not null and day_date is null)),
  constraint lodging_has_checkout check (kind <> 'lodging' or end_at is not null)
);
create index itinerary_trip_idx on public.itinerary_items(trip_id);
create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.family_spaces(id) on delete cascade,
  token_hash bytea not null unique,
  role text not null check (role in ('admin','editor','viewer')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid references auth.users(id),
  revoked_at timestamptz
);
create index invitations_family_idx on public.invitations(family_id);

create schema if not exists private;
create function private.has_family_role(p_family_id uuid, p_roles text[])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.family_members m
    where m.family_id = p_family_id and m.user_id = (select auth.uid()) and m.role = any(p_roles));
$$;
revoke all on function private.has_family_role(uuid,text[]) from public;
grant usage on schema private to authenticated;
grant execute on function private.has_family_role(uuid,text[]) to authenticated;

alter table public.family_spaces enable row level security;
alter table public.family_members enable row level security;
alter table public.trips enable row level security;
alter table public.itinerary_items enable row level security;
alter table public.invitations enable row level security;
create policy family_read on public.family_spaces for select to authenticated using (private.has_family_role(id, array['admin','editor','viewer']));
create policy family_update on public.family_spaces for update to authenticated using (private.has_family_role(id, array['admin'])) with check (private.has_family_role(id, array['admin']));
create policy members_read on public.family_members for select to authenticated using (private.has_family_role(family_id, array['admin','editor','viewer']));
create policy trips_read on public.trips for select to authenticated using (private.has_family_role(family_id, array['admin','editor','viewer']));
create policy trips_insert on public.trips for insert to authenticated with check (private.has_family_role(family_id, array['admin','editor']));
create policy trips_update on public.trips for update to authenticated using (private.has_family_role(family_id, array['admin','editor'])) with check (private.has_family_role(family_id, array['admin','editor']));
create policy trips_delete on public.trips for delete to authenticated using (private.has_family_role(family_id, array['admin']));
create policy items_read on public.itinerary_items for select to authenticated using (exists(select 1 from public.trips t where t.id = trip_id and private.has_family_role(t.family_id, array['admin','editor','viewer'])));
create policy items_insert on public.itinerary_items for insert to authenticated with check (exists(select 1 from public.trips t where t.id = trip_id and private.has_family_role(t.family_id, array['admin','editor'])));
create policy items_update on public.itinerary_items for update to authenticated using (exists(select 1 from public.trips t where t.id = trip_id and private.has_family_role(t.family_id, array['admin','editor']))) with check (exists(select 1 from public.trips t where t.id = trip_id and private.has_family_role(t.family_id, array['admin','editor'])));
create policy items_delete on public.itinerary_items for delete to authenticated using (exists(select 1 from public.trips t where t.id = trip_id and private.has_family_role(t.family_id, array['admin','editor'])));
create policy invites_read on public.invitations for select to authenticated using (private.has_family_role(family_id, array['admin']));

create function private.stamp_and_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'trips' and new.family_id is distinct from old.family_id then raise exception 'Cannot move trip to another family'; end if;
  if tg_table_name = 'itinerary_items' and new.trip_id is distinct from old.trip_id then raise exception 'Cannot move item to another trip'; end if;
  new.updated_at := now(); return new;
end;
$$;
create trigger trips_guard before update on public.trips for each row execute function private.stamp_and_guard();
create trigger items_guard before update on public.itinerary_items for each row execute function private.stamp_and_guard();

create function public.create_family(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Sign in required'; end if;
  if length(trim(p_name)) not between 1 and 80 then raise exception 'Enter a family name'; end if;
  insert into public.family_spaces(name) values (trim(p_name)) returning id into v_id;
  insert into public.family_members(family_id,user_id,role,display_name,email)
  values (v_id,v_user,'admin',auth.jwt()->'user_metadata'->>'full_name',auth.jwt()->>'email');
  return v_id;
end;
$$;
create function public.create_invitation(p_family_id uuid, p_role text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_token text;
begin
  if auth.uid() is null or not private.has_family_role(p_family_id,array['admin']) then raise exception 'Admin access required'; end if;
  if p_role not in ('admin','editor','viewer') then raise exception 'Invalid role'; end if;
  v_token := encode(extensions.gen_random_bytes(32),'hex');
  insert into public.invitations(family_id,token_hash,role,created_by,expires_at)
  values (p_family_id,extensions.digest(v_token,'sha256'),p_role,auth.uid(),now()+interval '7 days');
  return v_token;
end;
$$;
create function public.redeem_invitation(p_token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_inv public.invitations%rowtype; v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Sign in required'; end if;
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then raise exception 'Invalid invitation'; end if;
  update public.invitations set used_at = now(), used_by = v_user
  where token_hash = extensions.digest(p_token,'sha256') and used_at is null and revoked_at is null and expires_at > now()
  returning * into v_inv;
  if not found then raise exception 'Invitation expired, revoked, or already used'; end if;
  insert into public.family_members(family_id,user_id,role,display_name,email)
  values (v_inv.family_id,v_user,v_inv.role,auth.jwt()->'user_metadata'->>'full_name',auth.jwt()->>'email');
  return v_inv.family_id;
exception when unique_violation then raise exception 'You already belong to this family';
end;
$$;
create function public.revoke_invitation(p_invitation_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_family uuid;
begin
  select family_id into v_family from public.invitations where id = p_invitation_id;
  if v_family is null or not private.has_family_role(v_family,array['admin']) then raise exception 'Admin access required'; end if;
  update public.invitations set revoked_at = now() where id = p_invitation_id and used_at is null and revoked_at is null;
end;
$$;
create function public.set_member_role(p_family_id uuid,p_user_id uuid,p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_old text; v_admin_count integer;
begin
  if auth.uid() is null or not private.has_family_role(p_family_id,array['admin']) then raise exception 'Admin access required'; end if;
  if p_role not in ('admin','editor','viewer','remove') then raise exception 'Invalid role'; end if;
  perform 1 from public.family_spaces where id = p_family_id for update;
  select role into v_old from public.family_members where family_id = p_family_id and user_id = p_user_id for update;
  if v_old is null then raise exception 'Member not found'; end if;
  if v_old = 'admin' and p_role <> 'admin' then
    select count(*) into v_admin_count from public.family_members where family_id = p_family_id and role = 'admin';
    if v_admin_count <= 1 then raise exception 'A family needs at least one admin'; end if;
  end if;
  if p_role = 'remove' then delete from public.family_members where family_id = p_family_id and user_id = p_user_id;
  else update public.family_members set role = p_role where family_id = p_family_id and user_id = p_user_id; end if;
end;
$$;

revoke all on function public.create_family(text) from public;
revoke all on function public.create_invitation(uuid,text) from public;
revoke all on function public.redeem_invitation(text) from public;
revoke all on function public.revoke_invitation(uuid) from public;
revoke all on function public.set_member_role(uuid,uuid,text) from public;
grant execute on function public.create_family(text), public.create_invitation(uuid,text), public.redeem_invitation(text), public.revoke_invitation(uuid), public.set_member_role(uuid,uuid,text) to authenticated;
grant select, update on public.family_spaces to authenticated;
grant select on public.family_members, public.invitations to authenticated;
grant select, insert, update, delete on public.trips, public.itinerary_items to authenticated;
