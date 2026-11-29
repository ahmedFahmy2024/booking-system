# Staff delivery status and resend (B7.3)

Use the [verification skill](../SKILL.md) for launch, doctor, evidence and cleanup.

- The staff detail response adds `guestLinkDelivery` (`none`/`pending`/`processing`/`accepted`/`delivered`/`failed`, `deliveredAt`, `acceptedAt`, `attempts`) from the newest `guest-link` mail row for the booking reference. No recipient, credential, verifier or ciphertext is in the projection.
- `POST /bookings/:id/guest-link/resend` requires an active `admin` or `operations` session, reuses the stored unexpired credential, sends to the recorded email with a fresh `delivery_key`, and never updates the booking. A mail failure does not fail the request; `delivery.resend`/`resent` is written only when the adapter accepted.
- `POST /webhooks/resend` verifies the `svix-*` Standard Webhooks signature using `RESEND_WEBHOOK_SECRET`. Only `email.delivered` with a known `provider_message_id` stamps `delivered_at`, once. A missing secret returns 503; a missing/invalid signature returns 400. The raw body is never logged.
- The Arabic staff detail screen renders the status, the accepted/delivered time and a resend action for an unexpired link; a refusal shows a localized error and refreshes the pinned staff reads.

## Running

```powershell
npm --prefix apps/api run verify
npm --prefix apps/web run verify
npm --prefix apps/web run test:ui -- staff-bookings
npm --prefix apps/api run verify:mail-live
npm --prefix apps/api run seed:booking-e2e
npm --prefix apps/api run verify:booking-live
```

The live rehearsal asserts that the resent mail contains the same `gl_` credential, that `guestLinkExpiresAt`, booking status, counts and claims are unchanged, that a terminal mail failure stays on a new row with `delivered_at: null`, and that stamping the accepted row twice keeps one `delivered_at` instant. The browser scenarios stub the staff reads and resend through the real Vite `/api` proxy; no staff session or live guest data is used.

## Gotchas

- `RESEND_WEBHOOK_SECRET` is a new provisioning input; dev/CI stay on the local mail adapter and the webhook fails closed without a secret.
- There is no real provider call in rehearsals; signatures are generated locally in Vitest and `stampDelivery` is exercised against the isolated database.
- The detail projection shows the newest guest-link row; a later failed resend supersedes an earlier delivered row. To set `delivered_at` in a rehearsal, stamp the row whose delivery key was captured after the successful resend.
- The D7 90-day contact-retention decision is still pending with the venue owner; no deletion job exists.
