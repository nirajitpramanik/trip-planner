-- The existing family_* tables remain in place so current data and invites keep working.
-- The product now calls these spaces groups.
alter table public.trips
  add column status text not null default 'in_progress'
  check (status in ('idea', 'in_progress', 'complete'));
alter table public.trips alter column status set default 'idea';

alter table public.trips drop constraint trip_dates_valid;
alter table public.trips alter column start_date drop not null;
alter table public.trips alter column end_date drop not null;
alter table public.trips add constraint trip_dates_valid check (
  (start_date is null and end_date is null)
  or (start_date is not null and end_date is not null
      and end_date >= start_date and end_date <= start_date + 369)
);
alter table public.trips add constraint active_trip_has_dates
  check (status = 'idea' or start_date is not null);

-- A trip can move between groups only through this checked function. Other updates
-- still cannot change family_id directly.
create or replace function private.stamp_and_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'trips' and new.family_id is distinct from old.family_id
     and current_user <> 'postgres' then
    raise exception 'Use the trip editor to change groups';
  end if;
  if tg_table_name = 'itinerary_items' and new.trip_id is distinct from old.trip_id then
    raise exception 'Cannot move item to another trip';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create function public.update_trip(
  p_trip_id uuid,
  p_group_id uuid,
  p_title text,
  p_destination text,
  p_start_date date,
  p_end_date date,
  p_time_zone text,
  p_status text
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
    status = p_status
  where id = p_trip_id;
  return p_trip_id;
end;
$$;
revoke all on function public.update_trip(uuid,uuid,text,text,date,date,text,text) from public;
grant execute on function public.update_trip(uuid,uuid,text,text,date,date,text,text) to authenticated;
