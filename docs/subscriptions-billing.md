# Subscriptions, pricing and billing

One system in three parts that share the same Supabase tables:

| Part | Where | Does |
|---|---|---|
| RADX Control Center | `apps/control-center` → Subscription Management | Create and publish plans, prices, features, limits, add-ons, discounts; manage schools, payments, invoices, refunds, rules |
| Acadamix | Settings → Subscription & Billing (`src/features/subscription`) | See the plan and usage, compare, buy, upgrade, renew, cancel, download invoices |
| Backend | `supabase/migrations/20261223090*`, `functions/subscription-checkout`, `functions/platform-payments-webhook` | Decides what each school may do, calculates prices, confirms payments |

## Rules the code keeps

- Prices, limits and plan contents live only in the database. No plan name or price is written in the apps.
- Published plan versions never change. Editing a plan makes a new version. Schools keep the version they agreed to until RADX schedules a move.
- The database enforces limits and features (triggers and RPC checks). The lock screens in Acadamix only explain it.
- The browser sends a plan code and period, never an amount. A plan starts only after Razorpay's own record says the payment is captured.
- Every payment is a one-time payment that a school Admin approves. There are no automatic renewals.
- Expiry, downgrade or failed payment never deletes data. After the grace period the school can read but not add or change.
- `enforcement = 'monitor'` means nothing is blocked. The three schools that existed before this system start this way; RADX switches each one under Schools.

## How schools can pay

Subscriptions → Payments in the Control Center has two switches. Only the Super Owner can change them, and each change needs a reason and goes to the audit log.

| Switch | On | Off |
|---|---|---|
| Payment gateway | Schools pay online through Razorpay, once its keys are set | The database refuses new checkouts. Payments already made are still applied and refunds still work |
| Manual payment | Schools see the RADX payment details and tell RADX the bank reference. RADX records the payment on the school's page | Schools do not see it and no plan payment can be recorded |

Both start on. With both off, no school can pay for a plan. The payment details are sent to signed-in school Admins only. Storage invoices can always be recorded, because they have no online payment. Added by `20270110090000_payment_collection_methods.sql`; needs `platform-admin` from the same version.

## Counting

- Students: active student records. Left and transferred students are not counted.
- Storage: files stored for the school. An upload that crosses the limit may finish; the next one is refused.
- AI: requests in the calendar month (India time), checked before each request.

## Secrets (Supabase → Edge Functions → Secrets)

| Name | Needed for |
|---|---|
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Online checkout and refunds |
| `RAZORPAY_WEBHOOK_SECRET` | Verifying Razorpay's messages |
| `RAZORPAY_ALLOW_TEST_MODE` = `true` | Only while testing with `rzp_test_` keys. Without it, test keys are refused |
| `RESEND_API_KEY`, `RADX_EMAIL_FROM` | Email notices. Without them only in-app notices are sent |

None of these belong in Vercel or in any `VITE_` variable. Without the Razorpay keys, checkout says online payment is not available and offers a request to RADX; RADX can record a bank transfer in the Control Center.

Razorpay webhook URL: `https://<project-ref>.supabase.co/functions/v1/platform-payments-webhook`. Events: `payment.captured`, `payment.failed`, `order.paid`, `refund.created`, `refund.processed`, `refund.failed`.

## Going live, in this order

1. Apply `20261223090000_subscription_core`, `20261223090100_subscription_engine`, `20261223090200_subscription_admin`. They add tables and functions and can be run twice.
2. Deploy the edge functions `subscription-checkout` (verify_jwt off; it checks the login itself), `platform-payments-webhook`, `platform-admin`, `complete-school-setup`, `acadamix-ai`, `sms-connector`, `whatsapp-onboarding`.
3. Release the Control Center and Acadamix.
4. In the Control Center: enter prices, publish plans, fill in the RADX legal details and GST, then add the Razorpay keys and webhook.
5. Pay once in Razorpay test mode, then remove `RAZORPAY_ALLOW_TEST_MODE` and set the live keys.

Until step 1 is done the new Acadamix page says it is not switched on yet, and nothing is locked.

**Rollback:** redeploy the previous app and function versions. To stop all blocking at once: `update public.school_subscriptions set enforcement = 'monitor';`. The new tables can stay.

## Tests

```
PGUSER=postgres supabase/tests/subscriptions/run.sh        # local Postgres 16 only
deno test -A supabase/functions/_shared/billing/tests      # Razorpay is mocked
```

`tests/harness/billing.html` mounts the Acadamix screens without a login; the page that opens it supplies the backend.
