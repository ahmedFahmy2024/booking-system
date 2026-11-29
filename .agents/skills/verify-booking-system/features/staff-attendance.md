# Staff arrivals, venue payments and no-shows (B6.2)

Staff (`admin` and `operations`) record arrival and at-venue payment independently, each with a timestamp and the acting staff id. An unattended confirmed booking can be marked no-show from the showtime start. D5 keeps status, arrival and payment distinct; a no-show keeps its seat claims and its confirmation history.

## Sub-features and checks

- **Arrival.** `POST /staff/bookings/:id/arrival` requires an active staff session. A confirmed booking gets `arrived_at` and `arrived_by_user_id` in one compare-and-swap update; status and payment are untouched. Repeating returns the original 200 body byte-identically with the original actor and timestamp. A no-show booking cannot record an arrival.
- **Payment.** `POST /staff/bookings/:id/payment` sets `paid_at` and `paid_by_user_id` independently of arrival. It is allowed on a confirmed or no-show booking, refused on a cancelled one, and replays its original outcome.
- **No-show.** `POST /staff/bookings/:id/no-show` is allowed only from the stored showtime start and only when no arrival exists. Before start it returns 409 `showtime_not_started`; with an arrival it returns 409 `booking_already_arrived`. It sets `status = 'no_show'`, `no_show_at` and `no_show_by_user_id`, keeps claims, and replays its original outcome.
- **Races.** Two concurrent staff writes are arbitrated by a compare-and-swap `WHERE` clause; the loser re-reads and reports the winner's stored outcome without overwriting the actor or status.
- **Live path.** `npm --prefix apps/api run verify:booking-live` signs in the isolated admin and operations staff, records arrival/payment on a real booking, checks the stored actor and independent timestamps, exercises the no-show cutoff and a racing arrival/no-show pair, and verifies all six new columns exist. The fixture is removed before and after and prototype rows are unchanged.
- **Browser path.** `npm --prefix apps/web run test:ui -- staff-bookings` drives the detail screen with a stubbed API on the real Vite proxy: independent arrival/payment writes with cache invalidation, the two-step no-show confirmation, and a localized conflict that keeps the panel open. No live database or staff session is involved.

## Running it

```powershell
npm --prefix apps/api run db:migrate   # isolated unpooled booking_system_test only
npm --prefix apps/api run seed:booking-e2e
npm --prefix apps/api run verify:booking-live
npm --prefix apps/web run test:ui -- staff-bookings
```

Migrations through `0013_skinny_crusher_hogan.sql` must be applied to the isolated database before the live rehearsal.

## Gotchas

- The staff list and detail responses gained six nullable attendance fields; older API deployments lack them, so deploy the API before the web bundle (D8 serves both from one origin, keeping them in lockstep).
- `no_show` is a status value with no database CHECK constraint; `BOOKING_STATUSES` in the API schema and the web model are the authoritative enums.
- The arrival and payment responses deliberately omit `status` so a replay remains byte-identical after a later no-show or cancellation. The no-show response fixes `status: 'no_show'`.
- Occupancy counts claims of `confirmed` and `no_show` bookings so a no-show seat is not reported as newly available; cancellations still delete claims.
- A code-only revert is safe only before any attendance write has been accepted. After a real arrival, payment or no-show, reverting code leaves stored attribution that older screens cannot display, and reverting `0013` would drop the columns.
