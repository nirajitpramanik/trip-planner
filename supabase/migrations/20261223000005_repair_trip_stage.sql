-- Run this once after the groups/status migration if the old trips_status_check
-- still rejects Planning/Planned. It handles either a fully or partly applied
-- automatic-status migration without deleting trips or itinerary items.
begin;
alter table public.trips drop constraint if exists trips_status_check;
alter table public.trips drop constraint if exists active_trip_has_dates;
alter table public.trips drop constraint if exists trip_planning_state_valid;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'trips'
      and column_name = 'planning_state'
  ) then
    update public.trips
    set planning_state = case
      when planning_state is null or planning_state in ('idea', 'planning') then 'planning'
      else 'planned'
    end
    where planning_state is null or planning_state not in ('planning', 'planned');
  elsif exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'trips'
      and column_name = 'status'
  ) then
    update public.trips
    set status = case
      when status is null or status in ('idea', 'planning') then 'planning'
      else 'planned'
    end;
    alter table public.trips rename column status to planning_state;
  else
    raise exception 'Missing trip status column. Run the groups/status migration first.';
  end if;
end;
$$;

alter table public.trips alter column planning_state set default 'planning';
alter table public.trips alter column planning_state set not null;
alter table public.trips add constraint trip_planning_state_valid
  check (planning_state in ('planning', 'planned'));

-- Keep the update trigger safe for both tables as well.
create or replace function private.stamp_and_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'trips' then
    if new.family_id is distinct from old.family_id
       and current_user <> 'postgres' then
      raise exception 'Use the trip editor to change groups';
    end if;
  elsif tg_table_name = 'itinerary_items' then
    if new.trip_id is distinct from old.trip_id then
      raise exception 'Cannot move item to another trip';
    end if;
  else
    raise exception 'Unexpected table for stamp_and_guard: %', tg_table_name;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop function if exists public.update_trip(uuid,uuid,text,text,date,date,text,text);
create function public.update_trip(
  p_trip_id uuid,
  p_group_id uuid,
  p_title text,
  p_destination text,
  p_start_date date,
  p_end_date date,
  p_time_zone text,
  p_planning_state text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_source_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  select family_id into v_source_id from public.trips where id = p_trip_id for update;
  if v_source_id is null then raise exception 'Trip not found'; end if;
  if not private.has_family_role(v_source_id, array['admin','editor']) then
    raise exception 'Editor access required';
  end if;
  if p_group_id is distinct from v_source_id then
    if not private.has_family_role(v_source_id, array['admin']) then
      raise exception 'Only a group admin can move a trip out of this group';
    end if;
    if not private.has_family_role(p_group_id, array['admin','editor']) then
      raise exception 'Editor access required in the destination group';
    end if;
  end if;
  if p_start_date is null and exists (
    select 1 from public.itinerary_items where trip_id = p_trip_id
  ) then raise exception 'Remove itinerary items before clearing trip dates'; end if;
  update public.trips set
    family_id = p_group_id,
    title = trim(p_title),
    destination = trim(p_destination),
    start_date = p_start_date,
    end_date = p_end_date,
    time_zone = p_time_zone,
    planning_state = p_planning_state
  where id = p_trip_id;
  return p_trip_id;
end;
$$;
revoke all on function public.update_trip(uuid,uuid,text,text,date,date,text,text) from public;
grant execute on function public.update_trip(uuid,uuid,text,text,date,date,text,text) to authenticated;
commit;
