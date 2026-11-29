import { createHmac } from 'node:crypto'
import { PgDialect } from 'drizzle-orm/pg-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../../app.js'

type Patch = Record<string, unknown>

const state = vi.hoisted(() => ({
  updates: [] as Patch[],
  conditions: [] as unknown[],
}))

vi.mock('../../db/index.js', () => ({
  getDb: () => ({
    update: () => ({
      set: (patch: Patch) => ({
        where: async (condition: unknown) => {
          state.updates.push(patch)
          state.conditions.push(condition)
          return []
        },
      }),
    }),
  }),
}))

const secret = `whsec_${Buffer.from('b7-3-webhook-signing-key-32-bytes!').toString('base64')}`
const providerMessageId = 'provider-email-id-1'

function signedRequest(type = 'email.delivered', emailId = providerMessageId) {
  const payload = JSON.stringify({
    type,
    created_at: '2026-11-29T10:00:00.000Z',
    data: { email_id: emailId, to: ['guest@example.com'], subject: 'x' },
  })
  const messageId = 'msg_b73_1'
  const timestamp = String(Math.floor(Date.now() / 1000))
  const key = Buffer.from(secret.slice('whsec_'.length), 'base64')
  const signature = `v1,${createHmac('sha256', key)
    .update(`${messageId}.${timestamp}.${payload}`)
    .digest('base64')}`
  return {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'svix-id': messageId,
      'svix-timestamp': timestamp,
      'svix-signature': signature,
    },
    body: payload,
  }
}

beforeEach(() => {
  state.updates.length = 0
  state.conditions.length = 0
  process.env.RESEND_WEBHOOK_SECRET = secret
  process.env.DATABASE_URL = 'postgresql://user:pass@localhost/booking_system_test'
})

afterEach(() => {
  delete process.env.RESEND_WEBHOOK_SECRET
  delete process.env.DATABASE_URL
})

describe('POST /webhooks/resend (B7.3)', () => {
  it('stamps delivered_at once from a signed delivery event', async () => {
    const res = await app.request('/webhooks/resend', signedRequest())

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ received: true })
    expect(state.updates).toHaveLength(1)
    expect(state.updates[0].deliveredAt).toEqual(new Date('2026-11-29T10:00:00.000Z'))
    expect(state.updates[0].updatedAt).toBeInstanceOf(Date)
    const predicate = new PgDialect().sqlToQuery(state.conditions[0] as never)
    expect(predicate.sql).toContain('"delivered_at" is null')
    expect(predicate.params).toContain(providerMessageId)
  })

  it('repeats safely and targets only the signed provider message id', async () => {
    await app.request('/webhooks/resend', signedRequest())
    const replay = await app.request('/webhooks/resend', signedRequest())
    const unknown = await app.request('/webhooks/resend', signedRequest('email.delivered', 'unknown-id'))

    expect(replay.status).toBe(200)
    expect(unknown.status).toBe(200)
    expect(state.updates).toHaveLength(3)
    expect(state.updates.every((patch) => patch.deliveredAt instanceof Date)).toBe(true)
    const unknownPredicate = new PgDialect().sqlToQuery(state.conditions[2] as never)
    expect(unknownPredicate.params).toContain('unknown-id')
  })

  it('acknowledges other event types without a database write', async () => {
    const res = await app.request('/webhooks/resend', signedRequest('email.bounced'))

    expect(res.status).toBe(200)
    expect(state.updates).toHaveLength(0)
  })

  it('refuses an unsigned or tampered event before any write', async () => {
    const request = signedRequest()
    const tampered = {
      ...request,
      body: request.body.replace(providerMessageId, 'another-id'),
    }

    const unsigned = await app.request('/webhooks/resend', {
      method: 'POST',
      body: request.body,
    })
    const bad = await app.request('/webhooks/resend', tampered)

    expect(unsigned.status).toBe(400)
    expect(await unsigned.json()).toEqual({ error: 'webhook_invalid' })
    expect(bad.status).toBe(400)
    expect(state.updates).toHaveLength(0)
  })

  it('fails closed when the webhook secret is not configured', async () => {
    delete process.env.RESEND_WEBHOOK_SECRET

    const res = await app.request('/webhooks/resend', signedRequest())

    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'webhook_not_configured' })
    expect(state.updates).toHaveLength(0)
  })
})
