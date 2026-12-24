# Campus Safety AI and CCTV

A module of Acadamix, sold through the subscription system. Cameras are placed in School Design; an AI program inside the
school raises alerts; staff verify them. It never identifies people, never accuses anyone and never starts discipline.

```
camera / recorder ──LAN──> safety gateway (safety-gateway/) ──HTTPS──> safety-gateway function ──> Postgres
                           connectors: ONVIF, RTSP, NVR                                             │ incident + location from School Design
                           detector + rules                                                         │ who to alert, escalation, history
                                                                                                    ├─> app-wide warning (Realtime + 10 s check)
                                                                                                    └─> safety-worker: browser push, email; SMS module queue
```

| Part | Where |
|---|---|
| Tables, RLS, seeds, plan features and limits | `supabase/migrations/20261224090000_campus_safety_core.sql` |
| All functions, checks, scheduled jobs | `supabase/migrations/20261224090100_campus_safety_rpcs.sql` |
| Edge functions | `safety-gateway` (gateway sign-in with its own token), `safety-media` (evidence links), `safety-worker` (deliveries) |
| App | `src/features/campus-safety/`, the CCTV tab in `src/features/school-design/SchoolDesign.tsx` |
| RADX release, detections, usage | `apps/control-center/src/pages/Safety.tsx` |
| Teachers: warning in the Teacher Portal, alerts on their phone, detection texts | `supabase/migrations/20261230090000_campus_safety_teachers.sql`, `supabase/functions/_shared/safety/teacher.ts`, `src/features/teacher-attendance/TeacherSafety.tsx` |
| Gateway | `safety-gateway/` with its own README |

## Rules the code keeps

- The browser reads and writes only through `safety_*` functions. Each finds the person's school and rights itself;
  the school ID and role sent by the browser are never trusted. Tables have no direct write access.
- Camera address and password are sealed in the browser for one gateway (AES-256-GCM key wrapped with RSA-OAEP). The server
  stores only the sealed text and never returns it.
- The location comes from the camera's place in School Design at the time of the alert and is copied into the incident.
- Cameras are added from School Design with the CCTV tool or in the CCTV tab. They are Campus Safety records, not design objects.
- "See its view in 3D" draws what a camera would see from its place, height, direction and angle. It is always labelled a simulation
  and never uses camera pictures. The tilt is not stored, so it is estimated (aimed at the middle of the camera's range).
- The walk view of School Design (`walk.ts`, `scene/Inside.tsx`) works for every school with 3D; cameras appear in it only with
  Campus Safety. Rules for walls, doors and stairs: `npm run test:walk`. By hand: `/tests/harness/school-plan.html?editor&cctv`.
  If the plan changed since, the alert and the plan say so.
- Nothing runs before the Admin confirmed the privacy points. Placing a camera in a room whose name shows a toilet or changing room is refused.
- "Delivered" needs proof: the app showed it, or the provider confirmed it. Everything else is "Sent", "Failed" or "Not sent" with the reason.
- Evidence is in a private bucket. Links last a minute and each opening is logged. Files and incidents are removed after the school's own number of days.
- Practice alerts are marked in the database, on every screen and in every message, and are left out of all numbers.

## Rights

The Admin has all rights. Every other role starts with the least it needs and no camera; Safety Settings changes it per role
or person, including which cameras. 
Teachers have no Acadamix login. They get the warning in the Teacher Portal after signing in there with their Teacher ID and password: what,
where and when, without camera, picture, incident number or controls. With "Also when closed" their phone also gets a notification.
The page holds a random key for this (12 hours, 90 days with phone alerts); the database keeps only its hash. It ends on sign-out,
or when the teacher, the assignment or the module is switched off.

RADX company users have no way to footage, live pictures, incidents or evidence. The Control Center shows whether the module runs,
and counts and sizes against the plan, not how many alerts a school had.

## Subscription

Features `campus_safety.monitoring`, `.detect_movement`, `.detect_incident`, `.detect_security`, `.reports` and limits
`safety_cameras`, `safety_processing_hours_month`, `safety_evidence_bytes`, `safety_retention_days` are in the RADX catalogue. No plan includes them and
no price is set until RADX does it. Unlike older modules this one is refused by the database even for schools in monitor mode.

## Going live

1. Apply the three migrations, in order. Nothing is visible to schools yet.
2. Deploy `safety-gateway` and `safety-worker` (JWT check off, they check their own secrets), `safety-media` (JWT check on), `qr-attendance` (JWT check off) and `platform-admin`.
3. Secrets: `RADX_APP_URL`; for email `RESEND_API_KEY` and `RADX_EMAIL_FROM`; optional `VAPID_SUBJECT`. Browser push keys and the worker secret make themselves.
4. Deploy Acadamix and the Control Center.
5. Control Center: put the features and limits in packages, price the add-ons, then **Campus Safety > Make available**.
6. School: confirm the privacy points, pair a gateway, add cameras, set zones and rules, send a practice alert.

Rollback: turn the module off in the Control Center. It disappears everywhere and detection stops; no data is removed.

Before the first real school: legal review (DPDP Act, state CCTV rules, consent for minors), a check with the school's own cameras,
and a measured trial of each detection. What was measured on recorded material is in `safety-gateway/README.md`; no detection was
measured on a school's cameras yet.

## Tests

```bash
supabase/tests/campus-safety/run.sh                       # database: rights, isolation, alerts, limits
pytest safety-gateway/tests                               # gateway
TOOLS=... supabase/tests/campus-safety/e2e/up.sh          # local stack with a real RTSP camera stream
python supabase/tests/campus-safety/e2e/flow.py model.onnx
node supabase/tests/campus-safety/e2e/ui.mjs              # the real app in a browser, on a fresh stack
```
