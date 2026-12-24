# Sign-in verification codes (OTP)

A 6-digit emailed code after the password. It ships **switched off**; until it is switched on, login works as before.

| Part | Where |
| --- | --- |
| Reusable screen | `src/features/sign-in-code/OtpVerification.tsx` (used by login, registration and `/parent-notifications`) |
| Sending and checking | Edge Function `auth-otp` (deploy with `verify_jwt` off; the handler checks callers itself) |
| Limits, storage, enforcement | `supabase/migrations/20270101090000_sign_in_codes.sql` |
| Tests | `supabase/tests/sign-in-codes/run.sh` |

## How it is enforced
The code belongs to one signed-in session. `public.radx_check_sign_in()` runs before every API request and refuses a school
session that has not passed its code, so calling the API directly with only a password gets nothing. Files and live updates
have their own policies, and Edge Functions that use the service key call `owesSignInCode()`. **Any new Edge Function that
accepts a school user's session and then uses the service key must call it too.**
Control Center admins are not affected (they have their own two-step sign-in), nor is the Teacher Attendance Portal, which has its own password.

## Rules (table `auth_otp_settings`)
Code life 5 minutes, 5 attempts per code, resend after 45 seconds (30 to 60 allowed), 5 codes per 15 minutes, 20 a day,
15 wrong codes an hour per account, 40 codes per 15 minutes per network. Only a keyed hash of a code is stored.

## Going live, in this order
1. Add the secrets `RESEND_API_KEY` and `RADX_EMAIL_FROM` (an address on a domain verified in Resend).
2. Apply the migration, deploy `auth-otp`, and redeploy the functions that call `owesSignInCode()` and `parent-push-registration`.
3. Deploy the app. New registrations and unconfirmed Admins now get a code; ordinary login is unchanged.
4. Check that a real code arrives in an inbox. Then: `select private.set_sign_in_codes(true);`
   Signed-in users are asked for a code when they next open the app.

To switch off at once: `select private.set_sign_in_codes(false);`

Parent notifications send their code by SMS (Twilio secrets `TWILIO_*`). School logins have no mobile number stored, so their codes go by email.
Supabase still sends its own confirmation link at registration; either the link or the code confirms the email.
