# Booking system verification map

Use the [verification skill](../SKILL.md) for launch, doctor, evidence, and cleanup. The browser spec and the live claim invariants are separate commands.

- [Cinema booking journey](cinema-booking.md) — catalogue, seat selection, confirmation retry, persistence, and isolated-database claim invariants.
- [Guest booking details](guest-booking-details.md) — private-link read, generic denials, no credential in the DOM, and the live guest-detail path.
- [Guest cancellation](guest-cancellation.md) — explicit write, atomic seat release, two-hour cutoff, idempotent repeat, and cache invalidation.
- [Staff cancellation](staff-cancellation.md) — authenticated write with reason and actor, showtime-start cutoff, compare-and-swap under races, and the live staff path.
- [Admin showtime cancellation](admin-showtime-cancellation.md) — admin-only write with reason and actor, atomic booking cascade, booking trigger against the confirmation race, the live path, and the B7.2 per-guest notices.
- [Staff booking list, detail and occupancy](staff-bookings.md) — staff-only reads with reference/film/showtime/status filters, pagination in search params, frozen detail, occupancy counts, and the live/browser paths.
- [Staff arrivals, payments and no-shows](staff-attendance.md) — independent attributed writes, the showtime-start no-show cutoff, compare-and-swap races, and the live/browser paths.
- [Staff activity log](staff-activity.md) — attributed audit rows for significant staff changes, idempotent replays, the staff-only read projection, and the live/browser paths.
- [Durable mail delivery](mail-delivery.md) — encrypted queue rows, retry/idempotency states, Arabic RTL templates, provider acceptance vs delivery, and the isolated-database rehearsal.
- [Staff delivery status and resend](staff-delivery.md) — the detail projection, same-link resend, signed `delivered_at` webhook, and the live/browser paths.
