# Durable mail delivery (B7.1)

Outgoing mail is recorded in `mail_messages` before delivery (D6). Each row has a stable `delivery_key` (the Resend idempotency key), the kind, an AES-GCM encrypted recipient and payload, status (`pending`/`processing`/`accepted`/`failed`), attempts, retry time, provider message id, acceptance time, a nullable `delivered_at` and a centrally sanitized error. Provider acceptance is not delivery: `delivered_at` stays null until a signature-verified webhook sets it.

## Sub-features and checks

- **Adapter selection.** `MAIL_DRIVER=resend` selects the SDK adapter, which requires `RESEND_API_KEY` and `MAIL_FROM`; development and CI stay on the in-memory local adapter. The installed SDK returns `{ data, error }`, so errors are checked explicitly and retryable (429/5xx) vs terminal (other 4xx) failures are classified. Error text is sanitized so a recipient, link or credential is never stored in `last_error`.
- **Templates.** Arabic RTL HTML with `lang`/`dir` on `<html>` and the body child, a `<title>`, a single `<h1>`, descriptive link text, and a plain-text alternative. Booking confirmations carry the frozen film, Cairo time, auditorium, seat labels, total and reference plus the private link; staff invitations keep the 24-hour setup link; password resets keep the reset link.
- **Lifecycle.** `sendMail` enqueues after the business write commits and attempts delivery without failing the caller. If the queue write itself fails it sends nothing, so a delivery is never unrecorded. A same-key retry replays the original encrypted row. `drainMailQueue` atomically claims due rows with `FOR UPDATE SKIP LOCKED`, retries with bounded backoff, recovers stale claims, and can be run by the server interval or `npm run mail:drain` without double-delivery. Error text is sanitized centrally before it reaches `last_error`.
- **Live path.** `npm --prefix apps/api run verify:mail-live` uses the isolated database to assert three durable encrypted rows with accepted status, no plaintext credential, RTL templates, a retryable failure that becomes pending and then accepted after a due drain, and a terminal failure with no retry. It removes its fixture rows. `verify:booking-live` additionally asserts the confirmation row, and `auth:verify-flow` asserts the invitation row.

## Running it

```powershell
npm --prefix apps/api run db:migrate          # isolated unpooled booking_system_test only
npm --prefix apps/api run verify:mail-live
npm --prefix apps/api run seed:booking-e2e
npm --prefix apps/api run verify:booking-live
```

Migrations through `0015_naive_shaman.sql` must be applied to the isolated database before the live rehearsal. No real provider call is made: the local adapter is used with synthetic recipients.

## Gotchas

- The queue body is encrypted with the same derived key as guest credentials, so rotating `GUEST_LINK_KEY` also invalidates undelivered mail bodies; staff can resend an unexpired link, but old queued rows need a fresh delivery key.
- The provider idempotency window is 24 hours. A same-key replay after that window could send again, so retries should complete promptly; the durable row keeps its original stable key.
- Without `DATABASE_URL` (unit tests, local development) there is no durable row, but the adapter still runs; this preserves the pre-B7.1 call contract and keeps CI offline.
- B7.2 adds the `showtime-cancellation` kind, an Arabic RTL notice without a private link, `sendMailWithOutcome` for the per-recipient outcome, and a stable key `showtime-cancellation/<showtimeId>/<reference>` so a replayed cancellation never duplicates a row or a local delivery. Only bookings cancelled at the showtime's stored `cancelled_at` instant are notified; an earlier guest or staff cancellation is left alone. `verify:booking-live` asserts one accepted encrypted row per affected booking, no credential in the payload and no resend after replay.
- B7.3 adds the staff delivery projection, same-link resend and the signed webhook. See [staff delivery](staff-delivery.md); acceptance is still not delivery.
