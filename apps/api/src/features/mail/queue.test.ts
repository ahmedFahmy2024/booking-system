import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  localMailAdapter,
  sendMail,
  sendMailWithOutcome,
  setMailAdapter,
  drainMailQueue,
} from './index.js'

type FakeRow = Record<string, unknown>

const state = vi.hoisted(() => ({
  rows: [] as FakeRow[],
  updates: [] as FakeRow[],
  failInsert: false,
  selectCount: 0,
}))

vi.mock('../../db/index.js', () => ({
  getDb: () => ({
    insert: () => ({
      values: (values: FakeRow) => ({
        onConflictDoNothing: () => ({
          returning: async () => {
            if (state.failInsert) throw new Error('connection lost')
            if (state.rows.some((row) => row.deliveryKey === values.deliveryKey)) return []
            const row: FakeRow = {
              id: `row-${state.rows.length + 1}`,
              status: 'pending',
              attempts: 0,
              nextAttemptAt: null,
              providerMessageId: null,
              acceptedAt: null,
              deliveredAt: null,
              lastError: null,
              createdAt: new Date(),
              updatedAt: new Date(),
              ...values,
            }
            state.rows.push(row)
            return [row]
          },
        }),
      }),
    }),
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            state.selectCount++
            return state.rows
          },
          orderBy: () => ({
            limit: async () => {
              state.selectCount++
              return state.rows
            },
          }),
        }),
      }),
    }),
    update: () => ({
      set: (patch: FakeRow) => ({
        where: () => {
          const apply = async () => {
            state.updates.push(patch)
            Object.assign(state.rows[0] ?? {}, patch)
            return []
          }
          // Awaitable for a delivery update, with returning() for a claim.
          return {
            then: (
              resolved: (value: unknown) => unknown,
              rejected: (error: unknown) => unknown,
            ) => apply().then(resolved, rejected),
            returning: async () => {
              await apply()
              return state.rows.filter(
                (row) => row.status === 'pending' || row.status === 'processing',
              )
            },
          }
        },
      }),
    }),
  }),
}))

const message = {
  to: 'guest@example.com',
  subject: 'تأكيد حجزك',
  text: 'رابط خاص https://example.com/guest/bookings/b1?token=gl_secret',
  html: '<p>رابط خاص</p>',
  kind: 'guest-link' as const,
  deliveryKey: 'guest-link/b1',
}

beforeEach(() => {
  state.rows.length = 0
  state.updates.length = 0
  state.failInsert = false
  state.selectCount = 0
  process.env.DATABASE_URL = 'postgresql://user:pass@localhost/booking_system_test'
})

afterEach(() => {
  delete process.env.DATABASE_URL
  setMailAdapter(localMailAdapter)
  vi.restoreAllMocks()
})

describe('durable mail queue', () => {
  it('records an encrypted message before delivery and stores provider acceptance', async () => {
    const send = vi.fn(async (_message: unknown) => ({ accepted: true, providerMessageId: 'provider-1' }))
    setMailAdapter({ send })

    await sendMail(message)

    expect(state.rows).toHaveLength(1)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0]![0]).toMatchObject({
      deliveryKey: 'guest-link/b1',
      to: 'guest@example.com',
      html: '<p>رابط خاص</p>',
    })
    expect(state.rows[0]).toMatchObject({
      status: 'accepted',
      attempts: 1,
      providerMessageId: 'provider-1',
      lastError: null,
    })
    const serialized = JSON.stringify(state.rows[0])
    expect(serialized).not.toContain('gl_secret')
    expect(serialized).not.toContain('رابط خاص')
    expect(state.rows[0].deliveredAt).toBeNull()
  })

  it('replays the stored row when the same delivery key is retried', async () => {
    const send = vi.fn(async (_message: unknown) => ({ accepted: true, providerMessageId: 'provider-2' }))
    setMailAdapter({ send })

    await sendMail(message)
    await sendMail(message)

    expect(state.rows).toHaveLength(1)
    expect(send).toHaveBeenCalledTimes(2)
    expect((send.mock.calls[1]![0] as { deliveryKey: string }).deliveryKey).toBe('guest-link/b1')
    expect(state.selectCount).toBeGreaterThan(0)
  })

  it('keeps a retryable failure pending and drains it to accepted', async () => {
    setMailAdapter({
      send: vi.fn(async () => ({
        accepted: false,
        error: { name: 'rate_limit_exceeded', message: 'slow down', retryable: true },
      })),
    })

    await sendMail(message)
    expect(state.rows[0]).toMatchObject({ status: 'pending', attempts: 1 })
    expect(state.rows[0].nextAttemptAt).toBeInstanceOf(Date)
    expect(state.rows[0].lastError).toBe('slow down')

    const accepted = vi.fn(async () => ({ accepted: true, providerMessageId: 'provider-3' }))
    setMailAdapter({ send: accepted })
    const summary = await drainMailQueue()

    expect(summary).toEqual({ processed: 1, accepted: 1, retried: 0, failed: 0 })
    expect(state.rows[0]).toMatchObject({ status: 'accepted', attempts: 2 })
    expect(accepted).toHaveBeenCalledTimes(1)
  })

  it('marks a terminal provider error failed without scheduling a retry', async () => {
    setMailAdapter({
      send: vi.fn(async () => ({
        accepted: false,
        error: { name: 'validation_error', message: 'validation_error', retryable: false },
      })),
    })

    await sendMail(message)

    expect(state.rows[0]).toMatchObject({ status: 'failed', attempts: 1 })
    expect(state.rows[0].nextAttemptAt).toBeNull()
  })

  it('still delivers when no database is configured (development and CI)', async () => {
    delete process.env.DATABASE_URL
    const send = vi.fn(async () => ({ accepted: true }))
    setMailAdapter({ send })

    await sendMail(message)

    expect(state.rows).toHaveLength(0)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('does not send when the queue write fails and logs only the error class', async () => {
    state.failInsert = true
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const send = vi.fn(async (_message: unknown) => ({ accepted: true }))
    setMailAdapter({ send })

    await sendMail(message)

    expect(state.rows).toHaveLength(0)
    expect(send).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledWith('Mail queue write failed for', 'guest-link', 'Error')
    expect(error.mock.calls.flat().join(' ')).not.toContain('gl_secret')
  })

  it('returns a per-recipient outcome and never re-sends an accepted replay', async () => {
    const send = vi.fn(async (_message: unknown) => ({ accepted: true, providerMessageId: 'notice-1' }))
    setMailAdapter({ send })
    const notice = {
      ...message,
      kind: 'showtime-cancellation' as const,
      deliveryKey: 'showtime-cancellation/showtime-1/bkg_1',
    }

    const first = await sendMailWithOutcome(notice)
    const replay = await sendMailWithOutcome(notice)

    expect(first).toMatchObject({
      deliveryKey: notice.deliveryKey,
      enqueue: 'queued',
      accepted: true,
      providerMessageId: 'notice-1',
    })
    expect(replay).toMatchObject({ enqueue: 'queued', accepted: true })
    expect(send).toHaveBeenCalledTimes(1)
    expect(state.rows).toHaveLength(1)
    expect(state.rows[0].kind).toBe('showtime-cancellation')
    expect(state.rows[0].deliveredAt).toBeNull()
  })

  it('delivers a same-key message once when two callers race', async () => {
    const send = vi.fn(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 20))
      return { accepted: true, providerMessageId: 'concurrent' }
    })
    setMailAdapter({ send })
    const notice = {
      ...message,
      kind: 'showtime-cancellation' as const,
      deliveryKey: 'showtime-cancellation/showtime-1/bkg_race',
    }

    const outcomes = await Promise.all([
      sendMailWithOutcome(notice),
      sendMailWithOutcome(notice),
    ])

    expect(send).toHaveBeenCalledTimes(1)
    expect(state.rows).toHaveLength(1)
    expect(Number(state.rows[0].attempts)).toBe(1)
    expect(outcomes.some((outcome) => outcome.accepted)).toBe(true)
  })

  it('reports a failed queue write without sending or recording a delivery', async () => {
    state.failInsert = true
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const send = vi.fn(async () => ({ accepted: true }))
    setMailAdapter({ send })

    const outcome = await sendMailWithOutcome(message)

    expect(outcome).toMatchObject({ enqueue: 'failed', accepted: false })
    expect(outcome.error?.name).toBe('queue_write_failed')
    expect(send).not.toHaveBeenCalled()
    expect(state.rows).toHaveLength(0)
  })

  it('reports an offline outcome while still delivering locally', async () => {
    delete process.env.DATABASE_URL
    const send = vi.fn(async () => ({ accepted: true, providerMessageId: 'local-notice' }))
    setMailAdapter({ send })

    const outcome = await sendMailWithOutcome(message)

    expect(outcome).toMatchObject({ enqueue: 'offline', accepted: true })
    expect(send).toHaveBeenCalledTimes(1)
    expect(state.rows).toHaveLength(0)
  })

  it('sanitizes an adapter error before storing it as last_error', async () => {
    setMailAdapter({
      send: vi.fn(async () => ({
        accepted: false,
        error: {
          name: 'validation_error',
          message: 'bad guest@example.com https://example.com/?token=gl_secret',
          retryable: false,
        },
      })),
    })

    await sendMail(message)

    expect(state.rows[0].status).toBe('failed')
    expect(state.rows[0].lastError).toBe('validation_error')
  })
})
