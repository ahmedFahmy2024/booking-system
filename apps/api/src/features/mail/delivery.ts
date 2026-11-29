import { and, desc, eq, sql } from 'drizzle-orm'
import { getDb } from '../../db/index.js'
import { mailMessages } from '../../db/mail-schema.js'

/**
 * B7.3: staff-visible delivery state for a booking's private guest link.
 * `delivered` is derived from the provider webhook timestamp; provider
 * acceptance (`accepted`) is a different state and is never reported as
 * delivery. No recipient, credential or ciphertext is part of this projection.
 */
export const MAIL_DELIVERY_STATUSES = [
  'none',
  'pending',
  'processing',
  'accepted',
  'delivered',
  'failed',
] as const
export type MailDeliveryStatus = (typeof MAIL_DELIVERY_STATUSES)[number]

export interface GuestLinkDelivery {
  status: MailDeliveryStatus
  deliveredAt: string | null
  acceptedAt: string | null
  attempts: number
}

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (char) => `\\${char}`)

/**
 * The confirmation uses `guest-link/<reference>`; each staff resend uses a
 * fresh `guest-link/<reference>/resend-<uuid>` key. The reference is base64url
 * and may contain `_`, so the resend prefix is escaped before SQL LIKE.
 */
export async function guestLinkDeliveryFor(reference: string): Promise<GuestLinkDelivery> {
  const originalKey = `guest-link/${reference}`
  const resendPattern = `${escapeLike(`guest-link/${reference}/resend-`)}%`

  const [row] = await getDb()
    .select({
      status: mailMessages.status,
      attempts: mailMessages.attempts,
      acceptedAt: mailMessages.acceptedAt,
      deliveredAt: mailMessages.deliveredAt,
    })
    .from(mailMessages)
    .where(
      and(
        eq(mailMessages.kind, 'guest-link'),
        sql`(${mailMessages.deliveryKey} = ${originalKey} OR ${mailMessages.deliveryKey} LIKE ${resendPattern} ESCAPE '\\')`,
      ),
    )
    .orderBy(desc(mailMessages.createdAt))
    .limit(1)

  if (!row) return { status: 'none', deliveredAt: null, acceptedAt: null, attempts: 0 }

  return {
    status: row.deliveredAt ? 'delivered' : row.status,
    deliveredAt: row.deliveredAt?.toISOString() ?? null,
    acceptedAt: row.acceptedAt?.toISOString() ?? null,
    attempts: row.attempts,
  }
}
