# Software Updates

RADX Control Center → **Software Updates** releases three apps, each on its own:

| Card | What it is | What "live" means |
| --- | --- | --- |
| RADX Acadamix Desktop App | the Windows app | the newest published version under Website & Application Releases |
| RADX Parent Portal | `/parent/` | the build that this address serves |
| RADX Bus Portal | `/bus-device`, also inside the RADX Bus Android app | the build that this address serves |

Only the RADX Super Admin (role `super_owner`) can publish, update, schedule, cancel, withdraw or roll back. Every action needs a reason and is in the audit log. Other roles with `releases.read` can look.

## How a web app is released

1. A change to the Parent Portal or the Bus Portal is merged into `main`.
2. `.github/workflows/portal-builds.yml` builds each app by itself, opens it in a real browser, and hands it to RADX. GitHub proves its identity with a signed token, so there is no key to store. The files go to `radx-app-builds/<app>/<build>/` and are never changed again.
3. **Publish new version**: choose the build, a version number (1.2.3, always higher), a title, the update type, the schools, the share of phones and the release notes. The form is checked, then shown once more for confirmation. Nothing changes for schools yet.
4. **UPDATE NOW** (or a set time). Only one row for this one app changes, so the other two apps cannot move.

What happens after UPDATE NOW (`supabase/functions/software-updates`):

| Progress | Step |
| --- | --- |
| 10–40 % | every stored file is compared with its SHA-256 checksum. A problem stops here and nothing was changed |
| 55 % | the live version is switched |
| 60–75 % | the real address is opened until it answers with the new version (up to a minute; the page function keeps an answer for 10 seconds) |
| 95 % | every file is loaded from the real address and compared again |
| 100 % | only now "successful". The database refuses this status without the switch and the check |

If a check fails after the switch, the earlier version is put back, checked in the same way, and the update is marked **Failed**. If the service stops in the middle, the next minute continues from the last step.

## What the phones do (Parent Portal and Bus Portal)

Each phone keeps the version it runs, named in the cookie `radx_app_<app>`. `api/app.ts` answers with that version as long as it is released (`software_page`). A new visitor gets the live version.

With each regular answer of `transport-api` a phone says what it runs and learns what it is offered (`software_check`). The notice has **Update Now**, **Remind Me Later** and **View Release Notes**.

| Type | Remind Me Later | X |
| --- | --- | --- |
| Optional | 3 days | not again for this version |
| Recommended | 1 day | not again for this version |
| Critical security | 4 hours, never past the deadline | none |

A dismissed notice returns only when the version, its type or its deadline changes. After the deadline of a critical version only the update is left; a phone that opens the app then gets it at once (when the version is for every school). If the update fails, the app stays usable.

Update Now: the files are loaded next to the running app, each compared with its SHA-256 checksum; the new page is fetched and looked at; the phone switches and starts again. A small script in the head of `parent.html` and `bus-device.html` waits for the app to say that it has started. If it does not, the earlier version is put back and the failure is reported. Sign-in and stored bus positions stay on the phone. **"Updated" is counted only when the new version itself has reported.**

**A bus phone shows and does nothing during a trip**, while the bus moves or while it is offline. This is checked again right before the switch. A critical update that is due installs by itself when the trip is over.

### Some schools or some phones first

A version for selected schools, or for a share of phones, never becomes the live version. The other phones and new visitors keep the live one. From there:

- **Settings**: change title, type, deadline, schools and share. Widen the share step by step; phones that were in stay in.
- **Pause**: nobody new is offered it. **Take back**: phones that have it return to the live version at a quiet moment.
- **Release to everyone**: a normal update with the same check of the live address.

## The Windows app

Its versions are made under Website & Application Releases, because each needs a signed installer (see `radx-website-releases.md`). In **Testing** and without open points, a version appears here with UPDATE NOW. The update publishes it, checks that the release service offers it, downloads the installer and compares its checksum. If that fails the version is withdrawn. Each computer still asks its user before it installs.

## Rollback

- Web apps: any version that was live before, or "Original", the page that is deployed together with Acadamix. Phones with a newer version go back by themselves: a parent's phone when the parent returns to the app, a bus phone when no trip runs.
- Windows app: newer versions are withdrawn and the older one is offered again. **A computer that already installed the newer version keeps it**, until somebody installs the older one; the app tells them.

## Who still uses an older version

Phones and computers report their version. The page shows numbers for each school and a list of phones (short code, app, school, version, system, status, last check) from the last 60 days, never people; a bus phone is named by its bus. **Phone history** has every step: notice shown, postponed, started, updated, failed. "Not reported" are phones whose app has not reported yet. Computers appear from the first desktop version that contains this report.

## Limits

- The database, the edge functions, `/transport-sw.js`, and the icons and manifests in `/transport/` are shared by all versions. A rollback does not undo changes there, so database changes must keep working with the version before.
- The check after an update proves that the right files are served. That the app starts is tested by GitHub before the build is handed over, and by each phone after its update.
- The Acadamix management portal in the browser is still released through Vercel. Only the Windows app has a card.

## Going live the first time (in this order)

1. Run `supabase/migrations/20270106090000_software_updates.sql` in the Supabase SQL editor.
2. Deploy the edge functions `software-updates`, `transport-api` and `platform-admin` (Actions → Deploy Supabase edge function).
3. Merge. Control Center deploys itself, and GitHub makes the first two builds.
4. Deploy Acadamix (`radx-os`) on Vercel, so that `/parent/` and `/bus-device` ask for their live version. Until a version is installed they show the same page as before.
5. Publish the first versions and update one app at a time.

The phone notice and staged releases were added later. For them, in this order: `supabase/migrations/20270109090000_portal_update_offers.sql`, the edge functions `transport-api`, `software-updates` and `platform-admin`, the merge, and `radx-os` on Vercel. Builds made before that cannot be published any more, because they have no notice.

## Tests

- `supabase/tests/software-updates/run.sh`: database rules, on a local Postgres.
- `deno test --no-config supabase/functions/_shared/software/tests/`: the deployment service.
- `supabase/tests/software-updates/e2e/run.sh`: clicks through everything in a browser: `updates` is the Control Center, `phones` is what a parent's phone and a bus phone see and do.
- `npm run test:updates`: when a phone asks and when it keeps quiet.
