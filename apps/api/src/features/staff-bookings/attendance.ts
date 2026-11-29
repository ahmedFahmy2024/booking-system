import { zValidator } from '@hono/zod-validator'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../../auth/middleware.js'
import { requireStaff } from '../../auth/middleware.js'
import { getDb } from '../../db/index.js'
import {
  bookings,
  type BookingStatus,
  type StoredConfirmationResponse,
} from '../../db/schema.js'
import { recordStaffActivity } from '../activity/index.js'
import { isShowtimeStarted } from '../showtimes/schedule.js'

/**
 * B6.2 staff writes. D5 keeps status, arrival and venue payment separate:
 * arrival and payment are independent, attributed facts, and only an
 * unattended confirmed booking can become a no-show from the showtime start.
 * Every route is behind `requireStaff`, validates the id before any DB work,
 * uses a compare-and-swap, and replays its stored outcome for a lost response.
 */
export const staffAttendanceRoutes = new Hono<AuthEnv>()

const attendanceIdSchema = z.object({ id: z.uuid() })

interface AttendanceRow {
  id: string
  reference: string
  status: BookingStatus
  startsAt: Date
  arrivedAt: Date | null
  arrivedByUserId: string | null
  paidAt: Date | null
  paidByUserId: string | null
  noShowAt: Date | null
  noShowByUserId: string | null
  idempotencyResponse: StoredConfirmationResponse | null
}

async function readAttendanceRow(id: string): Promise<AttendanceRow | undefined> {
  const [row] = await getDb()
    .select({
      id: bookings.id,
      reference: bookings.reference,
      status: bookings.status,
      startsAt: bookings.startsAt,
      arrivedAt: bookings.arrivedAt,
      arrivedByUserId: bookings.arrivedByUserId,
      paidAt: bookings.paidAt,
      paidByUserId: bookings.paidByUserId,
      noShowAt: bookings.noShowAt,
      noShowByUserId: bookings.noShowByUserId,
      idempotencyResponse: bookings.idempotencyResponse,
    })
    .from(bookings)
    .where(eq(bookings.id, id))
    .limit(1)
  return row as AttendanceRow | undefined
}

/** A cinema booking keeps its start in the frozen confirmation; legacy rows use their own. */
function attendanceStartsAt(row: AttendanceRow): Date {
  return row.idempotencyResponse ? new Date(row.idempotencyResponse.startsAt) : row.startsAt
}

const toIso = (value: Date | null | undefined) => (value ? value.toISOString() : null)

/**
 * A replay returns the stored attendance fact without a new write. Re-appending
 * with that stored instant is idempotent and repairs an audit row whose
 * original append failed after the attendance write committed.
 */
async function replayAttendanceActivity(
  c: Context<AuthEnv>,
  action: 'booking.arrival' | 'booking.payment' | 'booking.no_show',
  outcome: 'arrived' | 'paid' | 'no_show',
  row: AttendanceRow,
  instant: Date | null,
  actorId: string | null,
) {
  if (!instant || !actorId) return
  await recordStaffActivity({
    action,
    outcome,
    actor: { id: actorId, name: c.get('session')!.user.name },
    targetType: 'booking',
    targetId: row.id,
    occurredAt: instant,
  })
}

/**
 * Fixed, credential-free projections. Arrival and payment deliberately omit
 * `status`: it may legitimately change later, and a replay must be byte-identical
 * to the original response after a lost connection.
 */
function arrivalResponse(row: AttendanceRow) {
  return {
    id: row.id,
    reference: row.reference,
    arrivedAt: toIso(row.arrivedAt),
    arrivedByUserId: row.arrivedByUserId,
  }
}

function paymentResponse(row: AttendanceRow) {
  return {
    id: row.id,
    reference: row.reference,
    paidAt: toIso(row.paidAt),
    paidByUserId: row.paidByUserId,
  }
}

function noShowResponse(row: AttendanceRow) {
  return {
    id: row.id,
    reference: row.reference,
    status: 'no_show' as const,
    noShowAt: toIso(row.noShowAt),
    noShowByUserId: row.noShowByUserId,
  }
}

staffAttendanceRoutes.post(
  '/:id/arrival',
  requireStaff,
  zValidator('param', attendanceIdSchema),
  async (c) => {
    const { id } = c.req.valid('param')
    const actorId = c.get('session')!.user.id
    const row = await readAttendanceRow(id)
    if (!row) return c.json({ error: 'booking_not_found' }, 404)

    if (row.arrivedAt) {
      await replayAttendanceActivity(c, 'booking.arrival', 'arrived', row, row.arrivedAt, row.arrivedByUserId)
      return c.json(arrivalResponse(row))
    }
    if (row.status === 'no_show') return c.json({ error: 'booking_no_show' }, 409)
    if (row.status !== 'confirmed') return c.json({ error: 'booking_not_confirmed' }, 409)

    const now = new Date()
    const updated = await getDb()
      .update(bookings)
      .set({ arrivedAt: now, arrivedByUserId: actorId })
      .where(and(eq(bookings.id, id), eq(bookings.status, 'confirmed'), isNull(bookings.arrivedAt)))
      .returning({ id: bookings.id })

    if (updated.length === 0) {
      const winner = await readAttendanceRow(id)
      if (!winner) return c.json({ error: 'booking_not_found' }, 404)
      if (winner.arrivedAt) {
        await replayAttendanceActivity(c, 'booking.arrival', 'arrived', winner, winner.arrivedAt, winner.arrivedByUserId)
        return c.json(arrivalResponse(winner))
      }
      if (winner.status === 'no_show') return c.json({ error: 'booking_no_show' }, 409)
      return c.json({ error: 'booking_not_confirmed' }, 409)
    }

    await recordStaffActivity({
      action: 'booking.arrival',
      outcome: 'arrived',
      actor: { id: actorId, name: c.get('session')!.user.name },
      targetType: 'booking',
      targetId: id,
      occurredAt: now,
    })

    return c.json(arrivalResponse({ ...row, arrivedAt: now, arrivedByUserId: actorId }))
  },
)

staffAttendanceRoutes.post(
  '/:id/payment',
  requireStaff,
  zValidator('param', attendanceIdSchema),
  async (c) => {
    const { id } = c.req.valid('param')
    const actorId = c.get('session')!.user.id
    const row = await readAttendanceRow(id)
    if (!row) return c.json({ error: 'booking_not_found' }, 404)

    if (row.paidAt) {
      await replayAttendanceActivity(c, 'booking.payment', 'paid', row, row.paidAt, row.paidByUserId)
      return c.json(paymentResponse(row))
    }
    if (row.status === 'cancelled') return c.json({ error: 'booking_not_payable' }, 409)

    const now = new Date()
    const updated = await getDb()
      .update(bookings)
      .set({ paidAt: now, paidByUserId: actorId })
      .where(
        and(
          eq(bookings.id, id),
          inArray(bookings.status, ['confirmed', 'no_show']),
          isNull(bookings.paidAt),
        ),
      )
      .returning({ id: bookings.id })

    if (updated.length === 0) {
      const winner = await readAttendanceRow(id)
      if (!winner) return c.json({ error: 'booking_not_found' }, 404)
      if (winner.paidAt) {
        await replayAttendanceActivity(c, 'booking.payment', 'paid', winner, winner.paidAt, winner.paidByUserId)
        return c.json(paymentResponse(winner))
      }
      return c.json({ error: 'booking_not_payable' }, 409)
    }

    await recordStaffActivity({
      action: 'booking.payment',
      outcome: 'paid',
      actor: { id: actorId, name: c.get('session')!.user.name },
      targetType: 'booking',
      targetId: id,
      occurredAt: now,
    })

    return c.json(paymentResponse({ ...row, paidAt: now, paidByUserId: actorId }))
  },
)

staffAttendanceRoutes.post(
  '/:id/no-show',
  requireStaff,
  zValidator('param', attendanceIdSchema),
  async (c) => {
    const { id } = c.req.valid('param')
    const actorId = c.get('session')!.user.id
    const row = await readAttendanceRow(id)
    if (!row) return c.json({ error: 'booking_not_found' }, 404)

    if (row.status === 'no_show' && row.noShowAt) {
      await replayAttendanceActivity(c, 'booking.no_show', 'no_show', row, row.noShowAt, row.noShowByUserId)
      return c.json(noShowResponse(row))
    }
    if (row.arrivedAt) return c.json({ error: 'booking_already_arrived' }, 409)
    if (row.status !== 'confirmed') return c.json({ error: 'booking_not_confirmed' }, 409)

    const now = new Date()
    if (!isShowtimeStarted(attendanceStartsAt(row), now)) {
      return c.json({ error: 'showtime_not_started' }, 409)
    }

    // Claims are deliberately kept: a no-show is an attendance outcome, not a
    // cancellation, and the showtime's history must stay intact (D5).
    const updated = await getDb()
      .update(bookings)
      .set({ status: 'no_show', noShowAt: now, noShowByUserId: actorId })
      .where(
        and(
          eq(bookings.id, id),
          eq(bookings.status, 'confirmed'),
          isNull(bookings.arrivedAt),
          isNull(bookings.noShowAt),
        ),
      )
      .returning({ id: bookings.id })

    if (updated.length === 0) {
      const winner = await readAttendanceRow(id)
      if (!winner) return c.json({ error: 'booking_not_found' }, 404)
      if (winner.status === 'no_show' && winner.noShowAt) {
        await replayAttendanceActivity(c, 'booking.no_show', 'no_show', winner, winner.noShowAt, winner.noShowByUserId)
        return c.json(noShowResponse(winner))
      }
      if (winner.arrivedAt) return c.json({ error: 'booking_already_arrived' }, 409)
      return c.json({ error: 'booking_not_confirmed' }, 409)
    }

    await recordStaffActivity({
      action: 'booking.no_show',
      outcome: 'no_show',
      actor: { id: actorId, name: c.get('session')!.user.name },
      targetType: 'booking',
      targetId: id,
      occurredAt: now,
    })

    return c.json(
      noShowResponse({ ...row, status: 'no_show', noShowAt: now, noShowByUserId: actorId }),
    )
  },
)
