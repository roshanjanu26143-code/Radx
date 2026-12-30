# RADX website, download centre and Windows releases

```
RADX Control Center ("Website & Application Releases")          GitHub Actions "Windows app"
  content, versions, notes, publish                   builds the .exe and its update signature
        │ platform-admin (Super Admin, audited)              │ uploaded by hand in Control Center
        ▼                                                    ▼
Postgres: website_*, release_*, app_releases   +   private bucket radx-releases, public bucket radx-website
        │
        ▼ radx-site edge function: published information only
        ├─> apps/website    public website; release pages are always current, other pages refresh once a minute
        └─> apps/desktop    RADX Acadamix for Windows: update check, verified update
```

| Part | Where |
|---|---|
| Versions, channels, testers, publishing rules, download counts | `supabase/migrations/20261225090000_radx_releases.sql` |
| Website content, revisions, settings, first texts | `supabase/migrations/20261225090100_radx_website.sql` |
| Public service | `supabase/functions/radx-site`, `supabase/functions/_shared/releases/` |
| Admin screens | `apps/control-center/src/pages/Website.tsx`, `pages/website/` |
| Website (Next.js) | `apps/website` |
| Desktop app (Tauri 2) | `apps/desktop`, and `src/features/desktop` in Acadamix |

Nothing about a version, price or download address is written in the website or the app. Both ask `radx-site`.

## The company and its products

RADX is the company. RADX Acadamix is its first product. `public.release_products` is the one list of RADX products, shared by Control Center, the releases and the website.

| Address | Shows |
|---|---|
| `/`, `/products`, `/about`, `/support` | RADX and every product that is shown on the website |
| `/download` | the newest Stable version of every product |
| `/<slug>`, `/<slug>/pricing`, `/<slug>/download`, `/<slug>/versions`, `/<slug>/release-notes` | one product |

- A new row in `release_products` is hidden until `is_public` is on. The database gives it an unpublished page in Website Content with the same key. Until that page is published, the website uses the product's summary and features. No code change or deployment is needed.
- A product cannot take an address the website already uses (`release_products_slug_reserved`, in `20261226100000_radx_website_products.sql`). Add new website pages to that list.
- Version numbers, installers, downloads and update checks are kept apart per product. The installer is named after the product.
- Plans without a `product` belong to Acadamix. The price page shows the published plans, limits, features and add-ons from Subscription Management. A feature marked "planned" there is shown as planned, and a feature that no plan has is left out. A product without prices has no price page.
- Every feature of a product is listed on its page, the ones with a picture first. A feature that also has `image_dark` shows both themes of the app next to each other; Acadamix has this for "Light or dark, your choice".
- The website itself has one fixed look and no theme button: amber for the company, orange for a product, light amber for every other page. The colours are at the top of `apps/website/app/globals.css`.
- A second product needs its own desktop app and build. `apps/desktop` and the "Windows app" action are for Acadamix.

## Rules the database keeps

- Only the RADX Super Admin (role `super_owner`) can create, upload, publish or withdraw. The right cannot be given to another role.
- Draft, Testing, Scheduled, Published, Deprecated, Withdrawn. Only Published and Deprecated versions are public.
- A version number is used once. After scheduling or publishing, its installer cannot be replaced.
- Publishing needs: an installer read by the server, the same version inside the file, a correct update signature, the minimum Windows version, and a release note.
- **Stable also needs a Windows publisher signature**, confirmed by the Super Admin on a Windows computer. The server sees that a file is signed and unchanged since; only Windows can judge the certificate. Unsigned builds can be Beta or Alpha and are labelled unsigned.
- A version withdrawn as unsafe can never be restored.
- The download buttons give the newest Stable version, straight from the button and without an account. Until there is a Stable version they give the newest published Beta, labelled as a Beta and as unsigned.
- Downloads are counted per day, version and channel. No address, name or device is stored. Installed copies report their version for [Software Updates](software-updates.md) after a school signs in: a random number of the computer, the school and the version, nothing about the person.

## Install on any device

Acadamix is also a web app that the browser installs: `https://radx-os.vercel.app/install` (`install.html`, `src/install`, `public/app`). There is no file, no key and no certificate, and it always opens the deployed version.

- Chrome and Edge on Windows, Linux, Mac, ChromeOS and Android: one Install button. The browser asks once to confirm.
- Safari on a Mac (Add to Dock) and on iPhone or iPad (Add to Home Screen): the browser gives pages no button, so the page shows the two steps. The same for Firefox and for pages opened inside other apps.
- Control Center, Products, Edit: the address of the install page and the devices the website names. The button shows while the product is live and at least one device is chosen.
- Control Center shows how many devices installed the product (Products, and the page of the product). The app tells `radx-site` once for each device, with the kind of device and nothing else (`src/install/count.ts`, `release_install_daily`). Safari does not report an installation, so there it counts when the installed app first opens. A removed app is not subtracted.
- The Windows installer below stays a separate download. While a product has an install button, the website offers that first.

## Setting up signing (once)

1. **Update key.** On your own computer run `npx @tauri-apps/cli@2 signer generate -w radx-update.key` and choose a password.
   - Keep `radx-update.key` and the password in a password manager, with a second copy. If it is lost, installed apps can no longer be updated and have to be reinstalled.
   - GitHub, Settings, Secrets and variables, Actions: secrets `RADX_UPDATE_PRIVATE_KEY` (contents of `radx-update.key`) and `RADX_UPDATE_PRIVATE_KEY_PASSWORD`; variable `RADX_UPDATE_PUBKEY` (contents of `radx-update.key.pub`).
   - Control Center, Website & Application Releases, Website Settings: paste the same public key. Never put the private key there, in the repository or in a chat.
2. **Windows publisher certificate.** Buy an OV or EV code-signing certificate in the company's name. The key is kept on a token or in the provider's cloud. Put the provider's signing command, with `%1` for the file, in the secret `RADX_SIGN_COMMAND` (a cloud key is needed to sign on GitHub). A new certificate does not remove the SmartScreen warning at once; that depends on reputation.

## Making a release

The version type is part of the number: `1.0.0` is Stable, `1.0.0-beta.1` is Beta, `1.0.0-alpha.1` is Alpha. The app shows it in the window title and in Help, About. Release builds only run from `main`. The app carries its own copy of the pages, so apply the database changes of `main` before you publish a build of it.

1. GitHub, Actions, "Windows app", Run workflow, version `1.0.0` (or `1.0.0-beta.1`). Download the result: the installer and its `.sig`.
2. Try it on a Windows 10 and a Windows 11 computer. For Stable, open Properties, Digital Signatures.
3. Control Center: Version Management, New version, upload both files, details, notes, Move to Testing, Confirm signature, Publish or Schedule.

If a version is bad: Withdraw it. The website and the update check fall back to the newest remaining version straight away (the home page after about a minute, and the download itself is refused at once). An app never installs an older version by itself: people uninstall and install the earlier one, and no school data is on the computer.

## Going live

1. Apply the two migrations, in order. They only add tables, functions, buckets and one scheduled job. They can be applied again safely.
2. Deploy the edge functions `radx-site` (new, no JWT check), then `platform-admin`, `acadamix-ai` and the SMS functions that use `_shared/sms/http.ts` (the desktop app's address `https://tauri.localhost` is allowed there).
3. Merge to `main`: Control Center deploys by itself. Redeploy `radx-os` so that Acadamix contains the desktop update screens.
4. Vercel, Add New Project, this repository, Root Directory `apps/website`, framework Next.js. No environment variables are needed. Preview copies can use `RADX_SITE_API` for another backend.
5. Add the chosen domain to that project, enter it as Website address in Website Settings, read every page, then switch on "Let search engines list the website".

Rollback: put the previous edge function versions and Vercel deployments back. The tables can stay; nothing in Acadamix depends on them.

## Tests

| What | How |
|---|---|
| Database rules | `PGHOST=… PGUSER=postgres supabase/tests/releases/run.sh` |
| Service, installer and signature checks | `make-fixtures.sh <folder>`, then `RADX_FIXTURES=<folder> deno test -A` in `supabase/functions/_shared/releases/tests` |
| Admin screens and website together | `supabase/tests/releases/e2e/serve.ts` and `flow.mjs` (sign-in and Supabase Storage are stand-ins) |
| Install, start, update, upgrade, remove on Windows | GitHub Actions "Windows app" on every pull request that touches it (Windows Server 2022 and 2025) |

## Known limits

- The free Supabase plan accepts files up to 50 MB. The installer is far smaller.
- The Windows app is 64-bit Intel/AMD. It needs internet: it shows the same Acadamix as the web, built into the program.
- GitHub has no Windows 10 or 11 desktop computers, so those have to be tried by hand before a Stable release.
- In the app, screens that need the web address (attendance QR codes, password reset links) use the public Acadamix address.
