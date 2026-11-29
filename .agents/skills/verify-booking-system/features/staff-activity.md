# Staff activity log (B6.3)

Significant staff changes to a booking, showtime, guest-link delivery or staff access append one `staff_activity` row with a stable event key, the action and outcome, the acting staff id and name snapshot, a timezone-aware instant, and an optional reason. No guest credential, verifier or contact detail is stored. The log is server-write-only; `GET /staff/activity` is staff-only (`requireStaff`, admin + operations).

## Sub-features and checks

- **Recording.** `recordStaffActivity` is called after a successful staff cancellation, showtime create/publish/price/cancel, arrival/payment/no-show, staff invite/role/deactivate/reactivate, or guest-link resend. The event key is derived from a stored outcome instant or a fixed resulting state, so a replay returns the original response without writing a second row. Writes without a stored instant compare-and-swap on that resulting state. Denied business outcomes and compare-and-swap losers write nothing.
- **Read route.** `GET /staff/activity` accepts `action`, `outcome`, `targetType`, `actorUserId`, `page` and `pageSize`. It returns a fixed nine-field projection, newest first, with total/page/pageCount; malformed filters are rejected before any database read.
- **Live path.** `npm --prefix apps/api run verify:booking-live` verifies the booking/showtime/attendance audit rows against the isolated database, checks the actor and reason, asserts one row after a replay, exercises the staff-only read with the fixed projection, and confirms migration `0014` columns. The fixture (including its audit rows) is removed before and after.
- **Browser path.** `npm --prefix apps/web run test:ui -- staff-activity` drives the new `/staff/activity` screen with a stubbed API on the real Vite proxy: URL-owned filters, back/forward/reload, placeholder rows during a gated refetch, a retryable route error, an empty state and Arabic RTL. No live session or contact data is used.

## Running it

```powershell
npm --prefix apps/api run db:migrate   # isolated unpooled booking_system_test only
npm --prefix apps/api run seed:booking-e2e
npm --prefix apps/api run verify:booking-live
npm --prefix apps/web run test:ui -- staff-activity
```

Migrations through `0014_skinny_james_howlett.sql` must be applied to the isolated database before the live rehearsal.

## Gotchas

- The audit append follows a committed write (like email delivery in D6) rather than sharing its transaction: `neon-http` has no interactive transactions, and a compare-and-swap loser must not log a change it did not make. The helper retries a transient append once with the same key, and every stored-outcome replay re-appends idempotently, so a client retry repairs a missing row without duplicating a write. A guest-link resend remains a new delivery event per call (the pre-existing resend re-sends the link), and repeated reactivation cycles share one event key.
- An out-of-band hard delete of a staff user nulls `actor_user_id`, so the `actor_name` snapshot is what keeps attribution readable. Staff are deactivated rather than deleted by policy.
- Film and auditorium catalogue edits (B3) are not recorded; B7.1 now stores delivery results in `mail_messages`, but staff-visible delivery status and provider webhook results remain B7.3 follow-ups. These are documented follow-ups, not defects in B6.3.
- A code-only revert hides the log but loses no booking or showtime history. Removing migration `0014` would drop the recorded trail and should be an explicit decision.
