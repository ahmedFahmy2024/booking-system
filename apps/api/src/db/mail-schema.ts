import { index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

/**
 * D6: outgoing mail is recorded durably before delivery so a provider or
 * process failure cannot lose a booking confirmation, staff invitation or
 * password reset. Delivery and acceptance are separate states: `accepted`
 * means the provider took the message, while `deliveredAt` is reserved for a
 * future delivery webhook (B7.3). The body is stored encrypted because a guest
 * link credential must stay recoverable for resend but never appear in logs.
 */
export const MAIL_KINDS = [
  'guest-link',
  'staff-invitation',
  'password-reset',
  'showtime-cancellation',
] as const
export type MailKind = (typeof MAIL_KINDS)[number]

export const MAIL_STATUSES = ['pending', 'processing', 'accepted', 'failed'] as const
export type MailStatus = (typeof MAIL_STATUSES)[number]

export type QueuedMail = typeof mailMessages.$inferSelect

export const mailMessages = pgTable(
  'mail_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Stable idempotency key: one logical send, safe to retry. */
    deliveryKey: text('delivery_key').notNull(),
    kind: text('kind', { enum: MAIL_KINDS }).notNull(),
    /** AES-256-GCM of the deliverable address; no contact detail at rest (D7). */
    recipient: text('recipient').notNull(),
    /** AES-256-GCM JSON { subject, text, html, locale }; never a plaintext link. */
    encryptedPayload: text('encrypted_payload').notNull(),
    status: text('status', { enum: MAIL_STATUSES }).notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    providerMessageId: text('provider_message_id'),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    /** Sanitized provider error name; never a recipient, link or credential. */
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('mail_messages_delivery_key_unique').on(t.deliveryKey),
    index('mail_messages_pending_idx').on(t.status, t.nextAttemptAt),
  ],
)
