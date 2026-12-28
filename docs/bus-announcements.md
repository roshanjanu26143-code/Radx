# Bus announcements and transport packages

Built on [transport-2.md](transport-2.md) and [parent-portal.md](parent-portal.md). It uses the same buses, routes, stops, drivers, trips, parents and invoices.

## What parents hear

| Announcement | When |
|---|---|
| Approaching | about 5 minutes before the stop of the child (school setting) |
| Very near | about 2 minutes before (school setting) |
| 1 minute away | only with a position younger than 60 seconds, accurate to 50 m, within 1 km of the stop |
| Held up on the way | the arrival time told before moves back by more than 3 minutes; at most every 5 minutes |
| Arrived, left | the bus reaches or leaves the stop |
| Late | behind the planned times of the stops |

- If several steps are due at once, only the most urgent is told. Each step is told once for each stop and trip.
- The minutes in a sentence are counted from the arrival time at the moment of speaking. Without an arrival time nothing is said. The reason of a delay is not known to the system, so none is given.
- A parent with several children hears the name of the child first. Only the bus and the stop of their own children count.

## The voice

There is no speech service, no key and no cost for each announcement. The language is the one chosen under Account.

- **English** is spoken by the text-to-speech engine of the phone, through the browser (Web Speech API).
- **Tamil and Telugu** are played from ready-made clips in `public/transport/voice`, because most computers and many phones have no voice for them. `src/parent/clip-rules.ts` picks the clips and `clips.ts` joins them. A phone loads only the clips it needs (5 to 20 KB each) and keeps them. They use everyday spoken words, and begin with a soft chime. The school chooses a female or a male voice under Transport, Bus devices, **Announcements**; it counts for all its parents. Clips cannot say names: they say "your stop", minutes above 20 are rounded to five, and a long registration number is shortened to its last four digits. They keep to the standard sentence; the school's own wording is in the notification.
- A phone that has its own Tamil or Telugu voice offers it under Account. That voice also says the stop, the child and the school's own wording. If one way fails, the other is tried.

The words of the clips are in `scripts/voice/make.py`, which makes them again with Indic-TTS of AI4Bharat (MIT). The notice that must stay with them is `public/transport/voice/NOTICE.txt`.

**Limit:** a web page can speak only while it is open on the screen. With the phone locked, the announcement arrives as a written notification. On the Bus page the screen stays on while the bus is on its way. Speaking with the phone locked would need a native Android app for parents.

The wording is edited under Transport, Bus devices, **Announcements**. The standard sentences are in `supabase/functions/_shared/parent/messages.ts`; the same file makes the notification, the spoken sentence and the history.

## GPS

- A position less accurate than 150 m, or one the bus cannot have reached (over 150 km/h), does not move the bus. A jump is believed when the next position confirms it. The school sees both under the bus.
- The phone keeps positions only during a trip and from 20 minutes before a planned one. The server also drops positions of phones outside trips, so older apps are covered. Fitted trackers work as before.

## Packages

Free, Starter, Growth, Premium and Custom hold a number of active buses and bus students, a GPS interval and optional daily numbers. They sit beside the Acadamix plan; the plan feature `transport.live_tracking` still decides whether a school has live tracking.

- Every school begins on Free with **limits that only alert**. RADX makes limits count for a school in RADX Control. Then no more buses or bus students can be added; what exists keeps running, and announcements and positions are never held back.
- At 80 % and 100 % both the school and RADX are told once.
- A larger package counts at once and is paid from the next month. A smaller one begins with the next month. A new list price reaches present schools only if RADX applies it, from the next month, with a message.
- Each paid month writes one line for the RADX invoice of the school. If the school has no storage charge that month, RADX makes the invoice under Usage and storage. No money is collected automatically.

RADX Control: Usage and storage, **Transport**. It holds counts and money only, no positions and no names of children or parents.

## Tests

```bash
supabase/tests/bus-announcements/run.sh          # steps, GPS checks, texts, packages, access
npm run test:parent                              # sentences in three languages, what is spoken and what is not
# in Chrome on local stacks, see the first lines of each file
node supabase/tests/bus-announcements/e2e/ui.mjs
node supabase/tests/bus-announcements/e2e/control.mjs
```

## Going live

1. Apply `20270111090000_bus_device_map`, then `20270112090000_transport_announcements`, then `20270112090100_transport_packages`.
2. Deploy the edge functions `transport-api` and `platform-admin`, both without JWT verification.
3. Deploy the website. RADX Control deploys from main by itself; until steps 1 and 2 are done its Transport page shows an error.
4. Install the new Android bus app when convenient. The present one keeps working.
