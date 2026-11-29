import { and, eq } from 'drizzle-orm'
import { getDb } from '../../db/index.js'
import { bookings } from '../../db/schema.js'
import { sendMailWithOutcome } from '../mail/index.js'
import { showtimeCancellationEmail } from '../mail/templates.js'

/**
 * D5/D6/B7.2: after a showtime cancellation commits, notify each guest whose
 * booking was cancelled by that event. The frozen confirmation outcome on the
 * booking supplies the display details; the recipient comes only from the
 * booking row and is never returned to the caller. One stable delivery key per
 * booking makes a replayed cancellation idempotent at the mail boundary.
 */
export interface CancellationNoticeInput {
  showtimeId: string
  /** The showtime's stored cancellation instant, also used on its bookings. */
  cancelledAt: Date
  reason: string
}

export interface CancellationNoticeSummary {
  recipients: number
  accepted: number
  failed: number
  /** Rows without a frozen cinema outcome (legacy/prototype history). */
  skipped: number
}

export async function notifyCancelledGuests(
  input: CancellationNoticeInput,
): Promise<CancellationNoticeSummary> {
  const summary: CancellationNoticeSummary = {
    recipients: 0,
    accepted: 0,
    failed: 0,
    skipped: 0,
  }

  const rows = await getDb()
    .select({
      reference: bookings.reference,
      customerEmail: bookings.customerEmail,
      cancelledAt: bookings.cancelledAt,
      outcome: bookings.idempotencyResponse,
    })
    .from(bookings)
    .where(and(eq(bookings.showtimeId, input.showtimeId), eq(bookings.status, 'cancelled')))

  // A showtime is cancelled once; a booking cancelled earlier by a guest or
  // staff member has a different instant and must not be notified again.
  const affected = rows.filter(
    (row) => row.cancelledAt?.getTime() === input.cancelledAt.getTime(),
  )
  summary.recipients = affected.length

  for (const row of affected) {
    const frozen = row.outcome
    if (
      !frozen?.reference ||
      !frozen.filmTitle ||
      !frozen.startsAt ||
      !frozen.auditoriumName ||
      typeof frozen.totalPiastres !== 'number'
    ) {
      summary.skipped++
      continue
    }

    try {
      const mail = showtimeCancellationEmail({
        reference: row.reference,
        filmTitle: frozen.filmTitle,
        startsAt: frozen.startsAt,
        auditoriumName: frozen.auditoriumName,
        seatLabels: frozen.seatLabels ?? [],
        totalPiastres: frozen.totalPiastres,
        reason: input.reason,
      })
      const outcome = await sendMailWithOutcome({
        to: row.customerEmail,
        kind: 'showtime-cancellation',
        locale: 'ar-EG',
        deliveryKey: `showtime-cancellation/${input.showtimeId}/${row.reference}`,
        ...mail,
      })
      if (outcome.accepted) summary.accepted++
      else summary.failed++
    } catch (error) {
      // No recipient, reference or link in operational logs (D8).
      console.error(
        'Showtime cancellation notice failed',
        error instanceof Error ? error.name : 'unknown',
      )
      summary.failed++
    }
  }

  return summary
}
