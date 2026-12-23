-- Apply after 20261223000004_fix_update_trigger.sql. The repair migration
-- numbered 00005 is only needed if an existing status conversion is incomplete.
-- Existing itinerary rows and their typed columns remain intact.
alter table public.itinerary_items
  add column details jsonb not null default '{}'::jsonb
  check (jsonb_typeof(details) = 'object');

alter table public.itinerary_items drop constraint if exists itinerary_items_kind_check;
alter table public.itinerary_items add constraint itinerary_items_kind_check
  check (kind in ('flight','train','transport','lodging','activity','food','note'));

alter table public.itinerary_items drop constraint if exists item_shape_valid;
alter table public.itinerary_items drop constraint if exists lodging_has_checkout;
alter table public.itinerary_items add constraint item_shape_valid check (
  (start_at is not null and day_date is null)
  or (start_at is null and end_at is null and day_date is not null)
);
