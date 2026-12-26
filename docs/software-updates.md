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
3. **Publish new version**: choose the build, a version number (1.2.3, always higher) and the release notes. Nothing changes for schools yet.
4. **UPDATE NOW** (or a set time). Only one row for this one app changes, so the other two apps cannot move.

What happens after UPDATE NOW (`supabase/functions/software-updates`):

| Progress | Step |
| --- | --- |
| 10–40 % | every stored file is compared with its SHA-256 checksum. A problem stops here and nothing was changed |
| 55 % | the live version is switched |
| 60–75 % | the real address is opened until it answers with the new version (up to a minute; Vercel keeps a page for 15 seconds) |
| 95 % | every file is loaded from the real address and compared again |
| 100 % | only now "successful". The database refuses this status without the switch and the check |

If a check fails after the switch, the earlier version is put back, checked in the same way, and the update is marked **Failed**. If the service stops in the middle, the next minute continues from the last step.

Phones learn the live version from the answers they already get. The Parent Portal loads it when the parent comes back to the app; a bus phone loads it when no trip is running. Sign-in and stored bus positions stay on the phone.

## The Windows app

Its versions are made under Website & Application Releases, because each needs a signed installer (see `radx-website-releases.md`). In **Testing** and without open points, a version appears here with UPDATE NOW. The update publishes it, checks that the release service offers it, downloads the installer and compares its checksum. If that fails the version is withdrawn. Each computer still asks its user before it installs.

## Rollback

- Web apps: any version that was live before, or "Original", the page that is deployed together with Acadamix.
- Windows app: newer versions are withdrawn and the older one is offered again. **A computer that already installed the newer version keeps it**, until somebody installs the older one; the app tells them.

## Who still uses an older version

Phones and computers report their version. The page shows numbers for each school from the last 60 days, never people. "Not reported" are phones whose app has not reported yet. Computers appear from the first desktop version that contains this report.

## Limits

- The database, the edge functions, `/transport-sw.js`, and the icons and manifests in `/transport/` are shared by all versions. A rollback does not undo changes there, so database changes must keep working with the version before.
- The check after an update proves that the right files are served. That the app starts is tested by GitHub before the build is handed over.
- The Acadamix management portal in the browser is still released through Vercel. Only the Windows app has a card.

## Going live the first time (in this order)

1. Run `supabase/migrations/20270106090000_software_updates.sql` in the Supabase SQL editor.
2. Deploy the edge functions `software-updates`, `transport-api` and `platform-admin` (Actions → Deploy Supabase edge function).
3. Merge. Control Center deploys itself, and GitHub makes the first two builds.
4. Deploy Acadamix (`radx-os`) on Vercel, so that `/parent/` and `/bus-device` ask for their live version. Until a version is installed they show the same page as before.
5. Publish the first versions and update one app at a time.

## Tests

- `supabase/tests/software-updates/run.sh`: database rules, on a local Postgres.
- `deno test --no-config supabase/functions/_shared/software/tests/`: the deployment service.
- `supabase/tests/software-updates/e2e/run.sh`: clicks through everything in a browser, with a parent's phone open next to it.
