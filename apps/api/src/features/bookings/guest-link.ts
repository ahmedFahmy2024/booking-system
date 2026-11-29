import { randomUUID } from 'node:crypto'
import { webUrl } from '../../auth.js'
import { guestLinkUrl } from '../guest/credentials.js'
import {
  bookingConfirmationEmail,
  guestLinkEmail,
} from '../mail/templates.js'
import { sendMailWithOutcome, type TrackedMailOutcome } from '../mail/index.js'

export interface GuestLinkDetails {
  filmTitle: string
  startsAt: string
  auditoriumName: string
  seatLabels: string[]
  totalPiastres: number
}

export interface GuestLinkOptions {
  details?: GuestLinkDetails
  /** A new key makes a staff resend a distinct delivery event (B6.3 note). */
  deliveryKey?: string
}

/**
 * The private credential is only ever placed in this email. Delivery is
 * enqueued and attempted after the booking write commits; a failure leaves the
 * booking and its stored link intact so staff can resend it (D2/D6).
 */
export async function sendGuestLinkWithOutcome(
  to: string,
  reference: string,
  credential: string,
  options: GuestLinkOptions = {},
): Promise<TrackedMailOutcome> {
  const url = guestLinkUrl(webUrl, reference, credential)
  const mail = options.details
    ? bookingConfirmationEmail({ ...options.details, reference, url })
    : guestLinkEmail(url)

  const deliveryKey = options.deliveryKey ?? `guest-link/${reference}`
  try {
    return await sendMailWithOutcome({ ...mail, to, kind: 'guest-link', deliveryKey })
  } catch {
    // A claim/decrypt/DB failure is a delivery failure, never a booking failure:
    // callers must keep the pre-existing {id, sent:true} resend contract (D6).
    // Log only the support reference, never the credential or the link.
    console.error('Guest link email failed for booking', reference)
    return {
      deliveryKey,
      enqueue: 'failed',
      accepted: false,
      error: { name: 'mail_delivery_error', message: 'guest link delivery failed', retryable: true },
    }
  }
}

export async function sendGuestLink(
  to: string,
  reference: string,
  credential: string,
  options: GuestLinkOptions = {},
): Promise<void> {
  try {
    await sendGuestLinkWithOutcome(to, reference, credential, options)
  } catch {
    // Log only the support reference, never the credential or the link.
    console.error('Guest link email failed for booking', reference)
  }
}

export function resendDeliveryKey(reference: string): string {
  return `guest-link/${reference}/resend-${randomUUID()}`
}
