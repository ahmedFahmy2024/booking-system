import { randomUUID } from 'node:crypto'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { getDb } from '../../db/index.js'
import { mailMessages, type MailKind, type QueuedMail } from '../../db/mail-schema.js'
import {
  decryptRecoverableSecret,
  encryptRecoverableSecret,
} from '../guest/credentials.js'
import { resendMailAdapter } from './resend.js'

export type { MailKind } from '../../db/mail-schema.js'

export interface MailMessage {
  to: string
  subject: string
  text: string
  html?: string
  kind: MailKind
  locale?: string
  /** Stable per logical send; used as the Resend idempotency key. */
  deliveryKey?: string
}

export interface MailSendError {
  name: string
  message: string
  retryable: boolean
}

export interface MailSendResult {
  accepted: boolean
  providerMessageId?: string
  error?: MailSendError
}

export interface MailAdapter {
  send(message: MailMessage): Promise<MailSendResult>
}

interface MailPayload {
  subject: string
  text: string
  html?: string
  locale: string
}

export type EnqueueResult =
  | { status: 'queued'; row: QueuedMail }
  | { status: 'offline' }
  | { status: 'failed' }

/** Retryable failures get a bounded backoff; a terminal failure never retries. */
const MAX_ATTEMPTS = 5
const RETRY_BASE_MS = 60_000
const RETRY_CAP_MS = 15 * 60_000
const STALE_CLAIM_MS = 10 * 60_000

// Development and CI adapter. Messages stay in memory so a token is never
// written to operational logs (D8). B7.1 adds durable enqueue and delivery.
const captured: MailMessage[] = []

export const localMailAdapter: MailAdapter = {
  async send(message) {
    captured.push(message)
    return {
      accepted: true,
      providerMessageId: `local-${message.deliveryKey ?? message.kind}`,
    }
  },
}

export function getCapturedMessages(): readonly MailMessage[] {
  return captured
}

export function clearCapturedMessages(): void {
  captured.length = 0
}

let adapter: MailAdapter = localMailAdapter

export function setMailAdapter(next: MailAdapter): void {
  adapter = next
}

function resolveAdapter(): MailAdapter {
  // Explicit opt-in: CI and development never reach the provider by default.
  return process.env.MAIL_DRIVER === 'resend' ? resendMailAdapter : adapter
}

function payloadOf(message: MailMessage): MailPayload {
  return {
    subject: message.subject,
    text: message.text,
    ...(message.html ? { html: message.html } : {}),
    locale: message.locale ?? 'ar-EG',
  }
}

function messageFromRow(row: QueuedMail): MailMessage {
  const payload = JSON.parse(decryptRecoverableSecret(row.encryptedPayload)) as MailPayload
  return {
    to: decryptRecoverableSecret(row.recipient),
    subject: payload.subject,
    text: payload.text,
    ...(payload.html ? { html: payload.html } : {}),
    kind: row.kind,
    locale: payload.locale,
    deliveryKey: row.deliveryKey,
  }
}

/** Defense in depth: no adapter may persist a recipient, link or credential in an error. */
function sanitizeDeliveryError(error: MailSendError | undefined): string {
  if (!error) return 'unknown delivery failure'
  const unsafe =
    error.message.includes('@') ||
    /https?:\/\//.test(error.message) ||
    error.message.includes('gl_')
  return unsafe || error.message.length === 0 ? error.name : error.message.slice(0, 200)
}

/**
 * Record the message before attempting delivery (D6). Without a configured
 * database - unit tests and local development - there is no queue, but the
 * adapter still runs, which keeps the pre-B7.1 call contract intact.
 */
export async function enqueueMail(message: MailMessage): Promise<EnqueueResult> {
  if (!process.env.DATABASE_URL) return { status: 'offline' }

  const deliveryKey = message.deliveryKey ?? `${message.kind}/${randomUUID()}`
  const encryptedPayload = encryptRecoverableSecret(JSON.stringify(payloadOf(message)))
  const recipient = encryptRecoverableSecret(message.to)

  try {
    const [inserted] = await getDb()
      .insert(mailMessages)
      .values({ deliveryKey, kind: message.kind, recipient, encryptedPayload })
      .onConflictDoNothing({ target: mailMessages.deliveryKey })
      .returning()
    if (inserted) return { status: 'queued', row: inserted }

    // A retry with the same key replays the original row and its original body.
    const [existing] = await getDb()
      .select()
      .from(mailMessages)
      .where(eq(mailMessages.deliveryKey, deliveryKey))
      .limit(1)
    if (existing) return { status: 'queued', row: existing }
    return { status: 'failed' }
  } catch (error) {
    // Never log the payload, recipient or error body: only the error class.
    console.error('Mail queue write failed for', message.kind, error instanceof Error ? error.name : 'unknown')
    return { status: 'failed' }
  }
}

function backoffMs(attempts: number): number {
  return Math.min(RETRY_BASE_MS * 2 ** Math.max(0, attempts - 1), RETRY_CAP_MS)
}

async function deliver(message: MailMessage, row: QueuedMail | null): Promise<MailSendResult> {
  let result: MailSendResult
  try {
    result = await resolveAdapter().send(message)
  } catch {
    result = {
      accepted: false,
      error: { name: 'adapter_error', message: 'mail adapter threw', retryable: true },
    }
  }

  if (row && process.env.DATABASE_URL) {
    const attempts = row.attempts + 1
    const update = result.accepted
      ? {
          status: 'accepted' as const,
          attempts,
          providerMessageId: result.providerMessageId ?? null,
          acceptedAt: new Date(),
          nextAttemptAt: null,
          lastError: null,
          updatedAt: new Date(),
        }
      : result.error?.retryable && attempts < MAX_ATTEMPTS
        ? {
            status: 'pending' as const,
            attempts,
            nextAttemptAt: new Date(Date.now() + backoffMs(attempts)),
            lastError: sanitizeDeliveryError(result.error),
            updatedAt: new Date(),
          }
        : {
            status: 'failed' as const,
            attempts,
            nextAttemptAt: null,
            lastError: sanitizeDeliveryError(result.error),
            updatedAt: new Date(),
          }

    try {
      await getDb().update(mailMessages).set(update).where(eq(mailMessages.id, row.id))
    } catch (error) {
      console.error('Mail delivery status update failed', error instanceof Error ? error.name : 'unknown')
    }
  }

  return result
}

/**
 * Enqueue durably, then attempt delivery without failing the caller's write.
 * If the queue write itself fails, no message is sent: a retry or a staff
 * resend will create a fresh stable key instead of an unrecorded delivery.
 */
export async function sendMail(message: MailMessage): Promise<void> {
  const enqueued = await enqueueMail(message)
  if (enqueued.status === 'failed') return

  const row = enqueued.status === 'queued' ? enqueued.row : null
  const toDeliver = row
    ? messageFromRow(row)
    : { ...message, deliveryKey: message.deliveryKey ?? `${message.kind}/${randomUUID()}` }
  await deliver(toDeliver, row)
}

/**
 * B7.2: claim a freshly queued row before delivering it. Two callers with the
 * same delivery key can both observe a `pending` row; only the one whose
 * conditional update wins may send, so a concurrent replay cannot duplicate a
 * delivery or race the attempts counter. A stale `processing` row is left to
 * the queue drain's 10-minute recovery.
 */
async function claimPending(row: QueuedMail): Promise<QueuedMail | null> {
  if (!process.env.DATABASE_URL) return row
  const [claimed] = await getDb()
    .update(mailMessages)
    .set({ status: 'processing', updatedAt: new Date() })
    .where(and(eq(mailMessages.id, row.id), eq(mailMessages.status, 'pending')))
    .returning()
  return claimed ?? null
}

/**
 * B7.2: the same enqueue-then-deliver flow, but with the per-recipient outcome
 * returned to callers that must record it (a showtime-cancellation notice).
 * `sendMail` keeps its void contract for existing callers.
 */
export interface TrackedMailOutcome extends MailSendResult {
  deliveryKey: string
  enqueue: EnqueueResult['status']
}

export async function sendMailWithOutcome(message: MailMessage): Promise<TrackedMailOutcome> {
  const deliveryKey = message.deliveryKey ?? `${message.kind}/${randomUUID()}`
  const enqueued = await enqueueMail({ ...message, deliveryKey })
  if (enqueued.status === 'failed') {
    return {
      deliveryKey,
      enqueue: 'failed',
      accepted: false,
      error: { name: 'queue_write_failed', message: 'mail queue write failed', retryable: true },
    }
  }
  if (enqueued.status === 'offline') {
    const outcome = await deliver({ ...message, deliveryKey }, null)
    return { deliveryKey, enqueue: 'offline', ...outcome }
  }

  const row = enqueued.row
  // A same-key replay of an accepted or claimed message must not send again.
  // The durable row is the record of the original outcome.
  if (row.status === 'accepted' || row.status === 'processing') {
    return {
      deliveryKey,
      enqueue: 'queued',
      accepted: row.status === 'accepted',
      ...(row.providerMessageId ? { providerMessageId: row.providerMessageId } : {}),
      ...(row.status === 'processing'
        ? {
            error: {
              name: 'delivery_in_progress',
              message: 'delivery already claimed',
              retryable: true,
            },
          }
        : {}),
    }
  }
  if (row.status === 'pending') {
    const claimed = await claimPending(row)
    if (!claimed) {
      return {
        deliveryKey,
        enqueue: 'queued',
        accepted: false,
        error: {
          name: 'delivery_in_progress',
          message: 'delivery already claimed',
          retryable: true,
        },
      }
    }
    const outcome = await deliver(messageFromRow(claimed), claimed)
    return { deliveryKey, enqueue: 'queued', ...outcome }
  }
  const outcome = await deliver(messageFromRow(row), row)
  return { deliveryKey, enqueue: 'queued', ...outcome }
}

export interface MailDrainResult {
  processed: number
  accepted: number
  retried: number
  failed: number
}

let draining = false

/**
 * Claim due rows atomically in one statement (no interactive transaction), so
 * the server timer and a manual drain cannot deliver the same row twice.
 * Stale claims are recovered after STALE_CLAIM_MS if a worker crashed mid-send.
 */
export async function drainMailQueue(limit = 20): Promise<MailDrainResult> {
  const summary: MailDrainResult = { processed: 0, accepted: 0, retried: 0, failed: 0 }
  if (!process.env.DATABASE_URL || draining) return summary

  draining = true
  try {
    const now = new Date()
    const staleBefore = new Date(now.getTime() - STALE_CLAIM_MS)
    const rows = await getDb()
      .update(mailMessages)
      .set({ status: 'processing', updatedAt: now })
      .where(
        inArray(
          mailMessages.id,
          sql`(
            SELECT id FROM mail_messages
            WHERE (status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ${now.toISOString()}))
               OR (status = 'processing' AND updated_at <= ${staleBefore.toISOString()})
            ORDER BY created_at
            LIMIT ${limit}
            FOR UPDATE SKIP LOCKED
          )`,
        ),
      )
      .returning()

    for (const row of rows) {
      try {
        const outcome = await deliver(messageFromRow(row), row)
        summary.processed++
        if (outcome.accepted) summary.accepted++
        else if (row.attempts + 1 < MAX_ATTEMPTS && outcome.error?.retryable) summary.retried++
        else summary.failed++
      } catch {
        // A corrupt row must not stop the rest of the queue; it stays claimed
        // until the stale-claim recovery picks it up again.
        summary.processed++
        summary.failed++
      }
    }
  } catch (error) {
    console.error('Mail queue drain failed', error instanceof Error ? error.name : 'unknown')
  } finally {
    draining = false
  }

  return summary
}
