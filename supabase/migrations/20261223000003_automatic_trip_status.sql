-- Apply after 20261223000002_groups_trip_status.sql.
-- Planning/Planned are chosen by a member. In progress/Complete are derived
-- in the app from trip dates in the trip's home time zone.
alter table public.trips drop constraint if exists active_trip_has_dates;
alter table public.trips drop constraint if exists trips_status_check;

update public.trips set status = case
  when status = 'idea' then 'planning'
  else 'planned'
end;
alter table public.trips rename column status to planning_state;
alter table public.trips add constraint trip_planning_state_valid
  check (planning_state in ('planning', 'planned'));
alter table public.trips alter column planning_state set default 'planning';

drop function public.update_trip(uuid,uuid,text,text,date,date,text,text);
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
