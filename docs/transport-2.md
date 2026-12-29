# Transport 2.0

Two apps on the existing address, fed by the existing buses, routes, drivers and students:

| Address | Who | Sign-in |
|---|---|---|
| `/bus-device` | the Android phone that stays in a bus | once, with an activation QR from Transport, Bus devices |
| `/parent/` | parents, see [parent-portal.md](parent-portal.md); `/parent-transport` leads there | school QR, mobile number from admission, one access code per phone |

The Bus Device lives at `https://radx-bus.vercel.app`, the Parent Portal at `https://radx-parents.vercel.app`. All addresses belong to the one Vercel project `radx-os`; `vercel.json` opens the right app at each. New QR codes use these addresses. Old codes at `radx-os.vercel.app` still work: a phone that is not in use yet moves to the new address, and one that is signed in or installed stays, because phones keep sign-ins and permissions for each address.

**Bus devices** is its own page in role permissions and belongs to the plan feature `transport.live_tracking`. Parents are managed under Peoples, **Parent portal**.

## Setting up a school

1. Transport, Routes: place every stop on the map and set pickup and drop times. Without a place, a stop cannot be recognised.
2. Transport, Bus devices, Tracking rules: place the school.
3. Transport, Buses: set the bus to active, with driver and, if there is one, the painted bus number.
4. Bus devices, View: plan the trips, then show the activation QR and scan it with the phone of the bus.
5. Peoples, Parent portal: choose parents, make codes, print the slips.

## How it works

- Phone positions go through the edge function `transport-api` into `school_bus_gps_positions`, the same table that fitted trackers use (`gps-ingest`). Live tracking and the trip engine treat both alike.
- A trigger runs the trip engine (`private.tp_process`) on new positions: it starts a trip inside its planned time when the bus drives off, marks stops, notices detours and ends the trip at the last stop. The driver can also start and end a trip.
- The road of a route is learned from the first complete trip. Before that no road is drawn and no detour is reported.
- Arrival times come from earlier trips (at least 3), or from the measured speed of the present trip (after 2 minutes and 300 metres). With neither, or without a fresh signal, no time is shown.
- `radx-transport-tick` (pg_cron, every minute) notices lost signals, late trips and trips that did not start. `radx-transport-push` starts the sender of browser notifications. The secret between them is made by the migration and kept in Vault.
- New positions send an empty message on a random channel for that trip. The parent app then asks `transport-api` again, which checks who is asking. It also asks every 15 seconds, so it works without that channel.

- What parents are told, the voice and the packages: [bus-announcements.md](bus-announcements.md).

## Security

- Phones and parents have no database login. They hold a random 256-bit token; only its SHA-256 hash is stored. The `transport_api_*` functions can be called only with the service role, which only `transport-api` has.
- Access codes and PINs of parents are stored with bcrypt; how they work is in [parent-portal.md](parent-portal.md).
- A number alone never gives access. A wrong number and a wrong code get the same answer.
- A parent sees only children whose admission record has their number, and only the bus of those children, and its position only during a trip.
- The new tables have row level security and no rights for `anon` or `authenticated`. The portal uses `transport_*` functions that check the page, the school and the plan.
- Codes, activations, replacements, revocations and rule changes are in the audit log.

## Background GPS

A browser stops reading the GPS when the screen goes off. The bus app keeps the screen on while it is open, and says so. For tracking with the screen off, install the Android app in `apps/bus-android`; the same page then uses its service.

## Costs

No paid service is used: no SMS, no key for the map, no push provider. The driver's road needs a key of the routing service Geoapify, whose free plan is enough for a small fleet: save it as the function secret `GEOAPIFY_KEY`. Without it the Bus Device offers only Google Maps. The key stays in `transport-api`; the phone sends its place, and Geoapify gets that place and the stops, no names. The street map comes from OpenStreetMap's public tiles, as in Live tracking. Their usage policy allows normal use but gives no guarantee for heavy traffic; with thousands of parents a paid or own tile server would be the next step.

## Tests

```bash
supabase/tests/transport-2/run.sh          # database: access, activation, trips, arrival times, alerts
TOOLS=/opt/t supabase/tests/transport-2/e2e/up.sh   # local stack, then e2e/ui.mjs drives portal and both apps in Chrome
```

## Going live

1. Apply `20270102090000_transport_2_core.sql` and `20270102090100_transport_2_rpcs.sql`.
2. Deploy the edge function `transport-api` without JWT verification (it checks its own tokens).
3. Deploy the website. `vercel.json` sends the two addresses to their own pages.
