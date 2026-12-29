# Parent portal 2.0

`/parent/` is an installable phone app for the parents of every school: Home, Bus, Report, Account. It reads the existing students, attendance, marks, announcements and bus records and stores no copies of them. `src/parent/` is the app, `supabase/functions/transport-api` the only door to the data, and `20270103090000_parent_portal_2.sql` the database part.

## For the school

1. Peoples, Parent portal: put the **School QR** on the notice board, choose parents, make codes, print the slips. How long an unused code is valid (1 to 90 days, normally 14) is set beside the QR.
2. Academic, Student performance, **Share with parents**: results stay hidden until they are shared, per examination and standard. The report card and the remarks can be left out.
3. Academic, Announcements: choose the priority and the audience: all parents, standards, sections or single students.
4. A new or lost phone: the parent asks in the app or at the office. **Make a new code** moves the access to the new phone as soon as it is used there; **Revoke access** ends it at once.

## Signing in

- School QR, mobile number from the admission records, access code. One code activates one phone and is used up in the same moment; the phone activated before is signed out. A wrong number and a wrong code get the same answer, so nobody can find out which numbers belong to parents.
- The phone keeps a random 256-bit token, the database only its SHA-256. Codes and PINs are stored with bcrypt. Five wrong codes lock a number for 15 minutes, and numbers and addresses are limited per hour.
- The screen lock is a PIN, and fingerprint or face through WebAuthn where the phone has it. The server keeps the lock: a locked phone gets no data. Only the public key of the phone is stored, never anything about a finger or a face. Five wrong PINs pause for 15 minutes, ten remove the access.

## What a parent can see

- Children whose admission record has the number of the parent, checked again on every request. Ids sent by the app are only used after that check.
- Marks of shared, published examinations only. A total, percentage or grade appears only when every subject has its marks.
- The bus of the own child, and its position only during a trip. A position older than three minutes is not shown as the present place. Phone numbers of driver and cleaner can be switched off in Bus devices, Tracking rules.

## Notifications

Browser push, free of charge, through the sender of Transport 2.0. Texts are in the language of the parent. On an iPhone they work only after the portal was added to the Home Screen (iOS 16.4 or later); the app says so. If the phone does not allow them, everything still arrives in the portal.

## Going live, in this order

1. Run `supabase/migrations/20270103090000_parent_portal_2.sql` (it can be run again without harm).
2. Deploy the function `transport-api`. If the site gets another address, set the secret `PARENT_PORTAL_ORIGINS` to it (several with commas); fingerprint unlock is tied to that address. Without it `https://radx-parents.vercel.app` and `https://radx-os.vercel.app` are used.
3. Deploy the website.

Between 1 and 3 the first parent page cannot sign anybody in with a password. Phones that are signed in stay signed in.

## Tests

```bash
npm run test:parent                        # every sentence in Tamil and Telugu, rules for results
supabase/tests/parent-portal/run.sh        # database: codes, lock, audience, results, isolation
MORE_SEED=supabase/tests/parent-portal/e2e/seed.sql TOOLS=/opt/t supabase/tests/transport-2/e2e/up.sh   # local stack
node supabase/tests/parent-portal/e2e/ui.mjs     # portal and school pages in Chrome, http://localhost:4180
node supabase/tests/parent-portal/e2e/push.mjs   # the notification switch: allowed, blocked, lost address
```
The live bus drive is part of `supabase/tests/transport-2/e2e/ui.mjs`.
