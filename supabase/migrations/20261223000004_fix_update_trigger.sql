-- Fix updates on trips and itinerary_items. PL/pgSQL can evaluate a field
-- reference even when an AND condition for the other table is false.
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
