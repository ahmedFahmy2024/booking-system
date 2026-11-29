import { relations, sql } from 'drizzle-orm'
import { check, index, integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { user } from './auth-schema.js'
import { showtimes } from './cinema-schema.js'

export * from './auth-schema.js'
// Cinema tables and their relations live in a focused module but are exported
// here so drizzle-kit and the runtime Drizzle schema see the same single entry.
export * from './cinema-schema.js'
// B7.1: durable outgoing mail records. Exported from the single schema entry so
// drizzle-kit and the runtime Drizzle client see the same table.
export * from './mail-schema.js'

export const services = pgTable('services', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  durationMinutes: integer('duration_minutes').notNull().default(30),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

// B2.4: the reference is a support identifier, not a credential. The column
// default lets ADD COLUMN backfill existing prototype rows with a unique value;
// new bookings also supply an explicit generated reference.
const referenceDefault = sql`'bkg_' || replace(gen_random_uuid()::text, '-', '')`

/** B5/B6.2: cancellation and no-show are status changes, never deletions (D5 history). */
export const BOOKING_STATUSES = ['confirmed', 'cancelled', 'no_show'] as const
export type BookingStatus = (typeof BOOKING_STATUSES)[number]

/**
 * The exact public response a confirmation returned, minus contact details.
 * The guest email stays on the booking row (alongside the legacy customer
 * name), so D7 retention clears it in one record while the rest of the outcome
 * remains available for idempotent replay (D4) and non-contact history.
 */
export interface StoredConfirmationResponse {
  id: string
  reference: string
  showtimeId: string
  filmTitle: string
  startsAt: string
  auditoriumName: string
  seatLabels: string[]
  seatIds: string[]
  unitPricePiastres: number
  totalPiastres: number
}

export const bookings = pgTable('bookings', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** Prototype rows keep a service; a cinema booking is scoped by showtime instead. */
  serviceId: integer('service_id').references(() => services.id),
  customerName: text('customer_name').notNull(),
  customerEmail: text('customer_email').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  /** Opaque identifier a guest quotes to staff; never accepted as a credential. */
  reference: text('reference').notNull().unique().default(referenceDefault),
  /** HMAC of the private guest credential; the credential itself is only emailed. */
  guestLinkVerifier: text('guest_link_verifier'),
  /** AES-256-GCM ciphertext so staff can resend the same unexpired link. */
  guestLinkEncrypted: text('guest_link_encrypted'),
  /** Fixed at issue time to startsAt + 7 days; a resend never extends it. */
  guestLinkExpiresAt: timestamp('guest_link_expires_at', { withTimezone: true }),
  /**
   * B3 adds the cinema showtime link as NULLABLE so prototype rows stay valid;
   * B4 populates it and derives guest-link expiry from showtime.starts_at.
   */
  showtimeId: uuid('showtime_id').references(() => showtimes.id),
  /** Accepted unit price snapshotted at confirmation; NULL on prototype rows. */
  unitPricePiastres: integer('unit_price_piastres'),
  /** Accepted total snapshotted at confirmation; NULL on prototype rows. */
  totalPiastres: integer('total_piastres'),
  /**
   * D5: cancellation and no-show change status, not arrival or venue payment.
   * The default backfills prototype rows as confirmed without rewriting data.
   * No CHECK constraint: the allowed values are owned by BOOKING_STATUSES.
   */
  status: text('status').$type<BookingStatus>().notNull().default('confirmed'),
  /** Set when a guest or staff cancellation is accepted; no actor for guests. */
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  /**
   * D5/B5.3: the staff actor who accepted a cancellation on the guest's
   * request; NULL for guest self-cancellation and older rows. Staff are
   * deactivated rather than deleted (see the permission matrix), so the
   * attribution stays valid; `set null` only guards an out-of-band deletion.
   */
  cancelledByUserId: text('cancelled_by_user_id').references(() => user.id, {
    onDelete: 'set null',
  }),
  /** Required, trimmed reason for a staff cancellation; NULL otherwise. */
  cancellationReason: text('cancellation_reason'),
  /** D5: arrival is independent of status and venue payment. */
  arrivedAt: timestamp('arrived_at', { withTimezone: true }),
  /** Staff member who recorded the arrival; attribution survives deactivation. */
  arrivedByUserId: text('arrived_by_user_id').references(() => user.id, {
    onDelete: 'set null',
  }),
  /** D5: venue payment is recorded independently of arrival and status. */
  paidAt: timestamp('paid_at', { withTimezone: true }),
  /** Staff member who recorded the at-venue payment. */
  paidByUserId: text('paid_by_user_id').references(() => user.id, {
    onDelete: 'set null',
  }),
  /** D5: set when an unattended confirmed booking is marked no-show at/after start. */
  noShowAt: timestamp('no_show_at', { withTimezone: true }),
  /** Staff member who marked the no-show. */
  noShowByUserId: text('no_show_by_user_id').references(() => user.id, {
    onDelete: 'set null',
  }),
  /** D4: stable key from the guest's confirmation attempt; NULL on older rows. */
  idempotencyKey: text('idempotency_key'),
  /** SHA-256 of the canonical request; reusing the key with another payload conflicts. */
  idempotencyFingerprint: text('idempotency_fingerprint'),
  /** Original 201 body (without the guest email) replayed after a lost response. */
  idempotencyResponse: jsonb('idempotency_response').$type<StoredConfirmationResponse>(),
}, (t) => [
  index('bookings_showtime_id_idx').on(t.showtimeId),
  uniqueIndex('bookings_idempotency_key_unique').on(t.idempotencyKey),
  check('bookings_unit_price_positive', sql`${t.unitPricePiastres} is null or ${t.unitPricePiastres} > 0`),
  check('bookings_total_positive', sql`${t.totalPiastres} is null or ${t.totalPiastres} > 0`),
])

/**
 * One row per claimed seat. The unique `(showtime_id, seat_id)` index is the
 * Postgres arbiter for competing confirmations: a multi-seat insert is atomic,
 * so a request that loses any seat creates neither the booking nor a partial
 * claim. Seat ids come from the frozen showtime snapshot rather than the live
 * seats table, whose rows may be replaced by a later auditorium edit.
 */
export const bookingSeats = pgTable('booking_seats', {
  id: uuid('id').primaryKey().defaultRandom(),
  bookingId: uuid('booking_id')
    .notNull()
    .references(() => bookings.id, { onDelete: 'cascade' }),
  showtimeId: uuid('showtime_id')
    .notNull()
    .references(() => showtimes.id),
  seatId: uuid('seat_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('booking_seats_showtime_seat_unique').on(t.showtimeId, t.seatId),
  index('booking_seats_booking_id_idx').on(t.bookingId),
])

export const bookingsRelations = relations(bookings, ({ one, many }) => ({
  service: one(services, { fields: [bookings.serviceId], references: [services.id] }),
  showtime: one(showtimes, { fields: [bookings.showtimeId], references: [showtimes.id] }),
  seats: many(bookingSeats),
}))

export const bookingSeatsRelations = relations(bookingSeats, ({ one }) => ({
  booking: one(bookings, { fields: [bookingSeats.bookingId], references: [bookings.id] }),
  showtime: one(showtimes, { fields: [bookingSeats.showtimeId], references: [showtimes.id] }),
}))

/**
 * B6.3 / D7: a durable audit trail for significant staff actions that change a
 * booking, delivery, staff access or a showtime. Each row records who acted
 * (id plus a name snapshot that survives deactivation), when, what changed and
 * the resulting outcome. No guest credential or contact detail is stored here.
 * The event key makes a replay of an already recorded outcome idempotent.
 */
export const STAFF_ACTIVITY_ACTIONS = [
  'booking.cancel',
  'booking.arrival',
  'booking.payment',
  'booking.no_show',
  'showtime.create',
  'showtime.publish',
  'showtime.price_change',
  'showtime.cancel',
  'staff.invite',
  'staff.role_change',
  'staff.deactivate',
  'staff.reactivate',
  'delivery.resend',
] as const
export type StaffActivityAction = (typeof STAFF_ACTIVITY_ACTIONS)[number]

export const STAFF_ACTIVITY_OUTCOMES = [
  'created',
  'cancelled',
  'arrived',
  'paid',
  'no_show',
  'published',
  'repriced',
  'role_changed',
  'deactivated',
  'reactivated',
  'invited',
  'resent',
] as const
export type StaffActivityOutcome = (typeof STAFF_ACTIVITY_OUTCOMES)[number]

export const STAFF_ACTIVITY_TARGET_TYPES = ['booking', 'showtime', 'staff'] as const
export type StaffActivityTargetType = (typeof STAFF_ACTIVITY_TARGET_TYPES)[number]

export const staffActivity = pgTable('staff_activity', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** Stable identity of the event so a replay never writes a second row. */
  eventKey: text('event_key').notNull().unique(),
  action: text('action').$type<StaffActivityAction>().notNull(),
  outcome: text('outcome').$type<StaffActivityOutcome>().notNull(),
  /** Staff are deactivated rather than deleted, but an out-of-band delete keeps the trail. */
  actorUserId: text('actor_user_id').references(() => user.id, { onDelete: 'set null' }),
  /** Snapshot so attribution survives deactivation or an out-of-band delete. */
  actorName: text('actor_name'),
  targetType: text('target_type').$type<StaffActivityTargetType>().notNull(),
  /** UUID or staff id of the record the action changed. */
  targetId: text('target_id').notNull(),
  /** Required reason for a cancellation; optional elsewhere. */
  reason: text('reason'),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('staff_activity_occurred_at_idx').on(t.occurredAt),
  index('staff_activity_actor_user_id_idx').on(t.actorUserId),
  index('staff_activity_target_idx').on(t.targetType, t.targetId),
])
