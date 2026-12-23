-- Apply this after 20261223000000_initial.sql on an existing project.
-- Deleting a family cascades to its members, trips, itinerary items, and invitations.
create policy family_delete on public.family_spaces
  for delete to authenticated
  using (private.has_family_role(id, array['admin']));

grant delete on public.family_spaces to authenticated;
