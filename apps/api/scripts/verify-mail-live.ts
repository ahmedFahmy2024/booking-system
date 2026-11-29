import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { neon } from '@neondatabase/serverless'
import {
  clearCapturedMessages,
  drainMailQueue,
  getCapturedMessages,
  localMailAdapter,
  sendMail,
  setMailAdapter,
} from '../src/features/mail/index.js'
import {
  bookingConfirmationEmail,
  showtimeCancellationEmail,
  passwordResetEmail,
  staffInvitationEmail,
} from '../src/features/mail/templates.js'

/**
 * B7.1 live rehearsal on the isolated database. Exercises the durable queue,
 * encrypted payload, Arabic templates, retry/terminal failure states and the
 * local adapter. B7.2 adds the showtime-cancellation notice template and kind.
 * Uses synthetic recipients and removes its rows afterwards;
 * no provider key or guest credential is printed. Run with
 * `npm run verify:mail-live` (loads apps/api/.env.test).
 */
for (const key of ['DATABASE_URL', 'DATABASE_URL_UNPOOLED'] as const) {
  const value = process.env[key]
  if (!value) throw new Error(`${key} is not set; load apps/api/.env.test first`)
  const target = new URL(value)
  const database = target.pathname.replace(/^\//, '')
  const pooled = target.hostname.includes('-pooler')
  if (key === 'DATABASE_URL' ? !pooled : pooled) {
    throw new Error(`Refusing to rehearse: ${key} is not the expected isolated connection type`)
  }
  if (database !== 'booking_system_test') {
    throw new Error(`Refusing to rehearse: ${key} points at ${database}`)
  }
}

const sql = neon(process.env.DATABASE_URL_UNPOOLED!)
const prefix = `b71-live-${randomUUID()}`
const credential = `gl_${randomUUID()}`
const guest = 'b71-guest@example.com'
const staff = 'b71-staff@example.com'
const results: Record<string, unknown> = {}

async function rowsFor(key: string) {
  return sql`
    SELECT delivery_key, kind, recipient, status, attempts, next_attempt_at,
           provider_message_id, accepted_at, delivered_at, last_error, encrypted_payload
    FROM mail_messages
    WHERE delivery_key = ${key}
  `
}

async function cleanup() {
  await sql`DELETE FROM mail_messages WHERE delivery_key LIKE ${`${prefix}%`}`
}

try {
  await cleanup()
  clearCapturedMessages()

  const url = `https://example.com/guest/bookings/b71?token=${credential}`
  const confirmation = bookingConfirmationEmail({
    reference: 'b71',
    filmTitle: 'فيلم التحقق',
    startsAt: '2030-07-15T16:00:00.000Z',
    auditoriumName: 'القاعة أ',
    seatLabels: ['A1', 'A2'],
    totalPiastres: 5000,
    url,
  })
  const invitation = staffInvitationEmail(url)
  const reset = passwordResetEmail(url)
  const messages = [
    { ...confirmation, to: guest, kind: 'guest-link' as const, deliveryKey: `${prefix}/confirmation` },
    { ...invitation, to: staff, kind: 'staff-invitation' as const, deliveryKey: `${prefix}/invitation` },
    { ...reset, to: staff, kind: 'password-reset' as const, deliveryKey: `${prefix}/reset` },
  ]
  for (const message of messages) await sendMail(message)

  const stored = await sql`
    SELECT delivery_key, kind, recipient, status, attempts, delivered_at, encrypted_payload
    FROM mail_messages
    WHERE delivery_key LIKE ${`${prefix}%`}
    ORDER BY delivery_key
  `
  assert.equal(stored.length, 3, 'expected three durable mail rows')
  for (const row of stored) {
    assert.equal(row.status, 'accepted')
    assert.equal(Number(row.attempts), 1)
    assert.equal(row.delivered_at, null, 'provider acceptance is not delivery')
    const payload = String(row.encrypted_payload)
    assert.ok(!payload.includes(credential), 'credential stored in clear')
    assert.ok(!payload.includes('@example.com'), 'recipient stored in the body')
    assert.ok(!String(row.recipient).includes('@example.com'), 'recipient stored in clear')
  }
  const captured = getCapturedMessages()
  assert.equal(captured.length, 3)
  for (const message of captured) {
    assert.ok(message.html?.includes('lang="ar"') && message.html.includes('dir="rtl"'))
    assert.equal(message.text.match(/https?:\/\//g)?.length, 1)
  }
  results.delivery = {
    rows: stored.length,
    statuses: stored.map((row) => row.status),
    attempts: stored.map((row) => Number(row.attempts)),
    rtlTemplates: captured.every((message) => message.html?.includes('dir="rtl"')),
    noPlaintextCredential: stored.every((row) => !String(row.encrypted_payload).includes(credential)),
  }

  const cancellation = showtimeCancellationEmail({
    reference: 'b71-cancel',
    filmTitle: 'فيلم التحقق',
    startsAt: '2030-07-15T16:00:00.000Z',
    auditoriumName: 'القاعة أ',
    seatLabels: ['A1'],
    totalPiastres: 2500,
    reason: 'صيانة القاعة',
  })
  await sendMail({
    ...cancellation,
    to: guest,
    kind: 'showtime-cancellation',
    deliveryKey: `${prefix}/cancellation`,
  })
  const [notice] = await rowsFor(`${prefix}/cancellation`)
  assert.equal(notice.kind, 'showtime-cancellation')
  assert.equal(notice.status, 'accepted')
  assert.equal(Number(notice.attempts), 1)
  assert.equal(notice.delivered_at, null)
  const noticeCaptured = getCapturedMessages().find(
    (message) => message.deliveryKey === `${prefix}/cancellation`,
  )
  assert.ok(noticeCaptured, 'the cancellation notice was not delivered locally')
  assert.ok(noticeCaptured.html?.includes('dir="rtl"'))
  assert.ok(noticeCaptured.text.includes('صيانة القاعة'))
  assert.equal(noticeCaptured.text.match(/https?:\/\//g), null)
  results.showtimeCancellation = {
    kind: notice.kind,
    status: notice.status,
    rtl: noticeCaptured.html.includes('dir="rtl"'),
    reasonIncluded: noticeCaptured.text.includes('صيانة القاعة'),
    noPrivateLink: noticeCaptured.text.match(/https?:\/\//g) === null,
  }

  setMailAdapter({
    async send() {
      return {
        accepted: false,
        error: { name: 'rate_limit_exceeded', message: 'rate_limit_exceeded', retryable: true },
      }
    },
  })
  await sendMail({ ...reset, to: guest, kind: 'password-reset', deliveryKey: `${prefix}/retry` })
  const [pending] = await rowsFor(`${prefix}/retry`)
  assert.equal(pending.status, 'pending')
  assert.equal(Number(pending.attempts), 1)
  assert.ok(pending.next_attempt_at, 'a retryable failure must schedule another attempt')

  // Simulate the backoff elapsing; a real worker retries only when due.
  await sql`
    UPDATE mail_messages
    SET next_attempt_at = now() - interval '1 second'
    WHERE delivery_key = ${`${prefix}/retry`}
  `
  setMailAdapter({ async send() { return { accepted: true, providerMessageId: 'live-provider-id' } } })
  const drain = await drainMailQueue(100)
  const [retried] = await rowsFor(`${prefix}/retry`)
  assert.equal(retried.status, 'accepted')
  assert.equal(Number(retried.attempts), 2)
  assert.equal(retried.provider_message_id, 'live-provider-id')
  results.retry = {
    pendingStatus: pending.status,
    scheduled: Boolean(pending.next_attempt_at),
    afterDrain: retried.status,
    attempts: Number(retried.attempts),
    drained: drain.processed,
  }

  setMailAdapter({
    async send() {
      return {
        accepted: false,
        error: { name: 'validation_error', message: 'validation_error', retryable: false },
      }
    },
  })
  await sendMail({ ...reset, to: guest, kind: 'password-reset', deliveryKey: `${prefix}/terminal` })
  const [terminal] = await rowsFor(`${prefix}/terminal`)
  assert.equal(terminal.status, 'failed')
  assert.equal(terminal.next_attempt_at, null)
  assert.equal(terminal.delivered_at, null, 'acceptance and delivery are distinct states')
  results.terminal = {
    status: terminal.status,
    scheduled: Boolean(terminal.next_attempt_at),
    deliveredAt: terminal.delivered_at,
  }
} finally {
  setMailAdapter(localMailAdapter)
  clearCapturedMessages()
  await cleanup()
}

console.log(JSON.stringify({ targetDatabase: 'booking_system_test', fixtureRemoved: true, results }))
