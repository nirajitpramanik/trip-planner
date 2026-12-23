# Gather & Go

A mobile-first shared trip planner for friends and family. The site is static; Supabase provides Google sign-in, private data, and invite logic. Trip data stays in Supabase and is never bundled into the site.

## What works

- Google sign-in and sign-out
- Multiple groups, with admin, editor, and viewer roles
- Assign a trip to a group and move it to another group when authorized
- Choose Planning or Planned before departure; In progress and Complete follow the trip dates automatically in its home time zone. Dates can be TBD while planning.
- Admin-only deletion of trips and groups, with name confirmation
- Seven-day, single-use invite links; token hashes are stored in the database
- Trips with dates, destination, and home time zone
- Flights, trains, other transport, stays, activities, and untimed notes with booking details
- Food plans, date-only plans, and optional type-specific fields stored in `itinerary_items.details` JSONB
- Day-by-day timeline, today shortcut, overnight transport on both days, and lodging through checkout morning
- JSON export containing a trip and its items

Admins can delete trips; editors can add and edit trips and items and delete items. All group members can see that group's trips. Moving a trip out of a group requires an admin role in the source group and an admin or editor role in the destination group. Offline editing, attachment storage, photo journals, and AI import are future work. Export a trip before travel if offline access matters; this first version does not yet cache private trips offline.

## Local setup

1. Create a **new** Supabase project for this app. Do not use a database from another app.
2. In Supabase SQL Editor, run [`supabase/migrations/20261223000000_initial.sql`](supabase/migrations/20261223000000_initial.sql). The migration creates tables, row-level security policies, and invite functions.
   If you already ran the initial migration, run [`supabase/migrations/20261223000001_family_delete.sql`](supabase/migrations/20261223000001_family_delete.sql), [`supabase/migrations/20261223000002_groups_trip_status.sql`](supabase/migrations/20261223000002_groups_trip_status.sql), [`supabase/migrations/20261223000003_automatic_trip_status.sql`](supabase/migrations/20261223000003_automatic_trip_status.sql), and [`supabase/migrations/20261223000004_fix_update_trigger.sql`](supabase/migrations/20261223000004_fix_update_trigger.sql) in order, skipping any you already ran. New projects should run all five migrations in order. The database keeps its existing `family_*` table names so current group data and invites continue working.
   If an existing project still rejects `planning` or `planned` with `trips_status_check`, run [`supabase/migrations/20261223000005_repair_trip_stage.sql`](supabase/migrations/20261223000005_repair_trip_stage.sql) once. It can finish a partly applied status conversion and restore the trip update function.
   For the redesigned Add plan form and Food type, run [`supabase/migrations/20261223000006_flexible_items_food.sql`](supabase/migrations/20261223000006_flexible_items_food.sql). New projects should run migrations 00000–00004, then 00006; 00005 is a repair for existing projects only.
3. In Supabase Authentication → Providers, enable Google and configure a Google OAuth client. Set the Google redirect URI to the Supabase callback URI shown in that screen.
4. In Supabase Authentication → URL Configuration, set **Site URL** to `http://localhost:5173/` while testing locally. Add the same `http://localhost:5173/` under **Redirect URLs**. After publishing on GitHub Pages, change Site URL to the final Pages URL and add that URL to Redirect URLs too.
5. Copy `.env.example` to `.env`. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from Supabase → Connect. This key is browser-safe; **never** put a service-role key here.
6. Run `npm install` and `npm run dev`. Open `http://localhost:5173/`.

The SQL must be applied and Google OAuth configured before sign-in and trip features can work. A local build alone cannot verify your Supabase configuration.

## GitHub Pages

The site has no server routes, so a Pages project site can serve it under a repository path. Set `VITE_BASE_PATH=/<repository-name>/` when building. In Supabase Auth redirect URLs, add the final Pages URL including that path, such as `https://USERNAME.github.io/REPOSITORY_NAME/`. The Google provider continues to use the **Supabase** callback URL.

Run `npm run build`; publish the generated `dist/` directory using your preferred Pages deployment workflow. `.env` is ignored by Git. The Supabase URL and publishable key are embedded in static assets by design; access to trip data is controlled by the SQL policies and authenticated user session.

## Security and data notes

- An invite is a bearer link. Anyone who obtains it can redeem it once after Google sign-in, so share it privately. An admin can revoke an unused link.
- The browser removes an invite token from the address bar and keeps it in session storage during sign-in.
- Trip exports include booking details. Store or share them with the same care as confirmations.
- The app uses the browser's time-zone database. Choose IANA names such as `Europe/Lisbon` and `America/New_York`.
- Supabase Free projects can pause after inactivity. JSON export is available; a read-only offline cache is not yet implemented.

## Verification

`npm run build` checks TypeScript and produces the static site. Before real use, test with two Google accounts: one admin and one invited member. Confirm a non-member cannot read a group trip, a viewer cannot edit, an invite cannot be reused, and revocation blocks redemption.
