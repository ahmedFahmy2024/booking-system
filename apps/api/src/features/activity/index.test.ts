import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The read route and the recording helper both use getDb() at request time.
// Mock it and the session boundary so the suite needs no DATABASE_URL.
const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  select: vi.fn(),
  from: vi.fn(),
  where: vi.fn(),
  orderBy: vi.fn(),
  limit: vi.fn(),
  offset: vi.fn(),
  insert: vi.fn(),
  values: vi.fn(),
  onConflictDoNothing: vi.fn(),
}))

vi.mock('../../auth.js', () => ({
  webUrl: 'http://localhost:5173',
  auth: {
    api: { getSession: mocks.getSession },
    handler: vi.fn(),
  },
}))

vi.mock('../../db/index.js', () => ({
  getDb: () => ({ select: mocks.select, insert: mocks.insert }),
}))

import { app } from '../../app.js'
import { recordStaffActivity } from './index.js'

const actorId = '11111111-1111-4111-8111-111111111111'
const bookingId = '22222222-2222-4222-8222-222222222222'
const occurredAt = new Date('2026-12-01T10:00:00.000Z')

const row = {
  id: '33333333-3333-4333-8333-333333333333',
  eventKey: `booking.cancel:${bookingId}:${occurredAt.toISOString()}`,
  action: 'booking.cancel',
  outcome: 'cancelled',
  actorUserId: actorId,
  actorName: 'Fatma',
  targetType: 'booking',
  targetId: bookingId,
  reason: 'Guest request',
  occurredAt,
}

const operationsSession = {
  user: { id: 'ops-1', role: 'operations' },
  session: { id: 'session-ops' },
}
const adminSession = {
  user: { id: 'admin-1', role: 'admin', name: 'Admin' },
  session: { id: 'session-admin' },
}
const bannedSession = {
  user: { id: 'ops-2', role: 'operations', banned: true },
  session: { id: 'session-banned' },
}
const wrongRoleSession = {
  user: { id: 'guest-1', role: 'customer' },
  session: { id: 'session-guest' },
}

let countResponse: { count: number }[]
let rowsResponse: typeof row[]

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(occurredAt)
  countResponse = [{ count: 1 }]
  rowsResponse = [row]

  const thenable = (value: unknown) => ({
    then: (resolve: (result: unknown) => unknown, reject?: (error: unknown) => unknown) =>
      Promise.resolve(value).then(resolve, reject),
  })

  mocks.select.mockReturnValue({ from: mocks.from })
  // The count query may stop after from() (no filters) or continue through
  // where(); both are awaitable. The rows query continues the where chain
  // through orderBy → limit → offset to resolve with the page rows.
  mocks.from.mockReturnValue({ where: mocks.where, ...thenable(countResponse) })
  mocks.where.mockImplementation(() => ({
    orderBy: mocks.orderBy,
    ...thenable(countResponse),
  }))
  mocks.orderBy.mockReturnValue({ limit: mocks.limit })
  mocks.limit.mockReturnValue({ offset: mocks.offset })
  mocks.offset.mockImplementation(() => Promise.resolve(rowsResponse))

  mocks.insert.mockReturnValue({ values: mocks.values })
  mocks.values.mockReturnValue({ onConflictDoNothing: mocks.onConflictDoNothing })
  mocks.onConflictDoNothing.mockResolvedValue(undefined)
})

afterEach(() => {
  vi.useRealTimers()
})

function get(query = '') {
  return app.request(`/staff/activity${query}`)
}

describe('B6.3 staff activity read route', () => {
  it('denies anonymous, banned and unknown-role requests before any database work', async () => {
    mocks.getSession.mockResolvedValueOnce(null)
    expect((await get()).status).toBe(401)
    mocks.getSession.mockResolvedValueOnce(bannedSession)
    expect((await get()).status).toBe(403)
    mocks.getSession.mockResolvedValueOnce(wrongRoleSession)
    expect((await get()).status).toBe(403)

    expect(mocks.select).not.toHaveBeenCalled()
    expect(mocks.insert).not.toHaveBeenCalled()
  })

  it.each([operationsSession, adminSession])(
    'returns a fixed newest-first projection for an active staff session',
    async (session) => {
      mocks.getSession.mockResolvedValue(session)

      const res = await get()
      const body = await res.json()

      expect(res.status).toBe(200)
      expect(body).toEqual({
        items: [
          {
            id: row.id,
            action: row.action,
            outcome: row.outcome,
            actorUserId: actorId,
            actorName: 'Fatma',
            targetType: row.targetType,
            targetId: bookingId,
            reason: row.reason,
            occurredAt: occurredAt.toISOString(),
          },
        ],
        total: 1,
        page: 1,
        pageSize: 20,
        pageCount: 1,
      })
      const text = JSON.stringify(body)
      expect(text).not.toContain('eventKey')
      expect(text).not.toContain('customerEmail')
      expect(text).not.toContain('guestLink')
      expect(mocks.orderBy).toHaveBeenCalled()
    },
  )

  it('includes validated filters and pagination in the query', async () => {
    mocks.getSession.mockResolvedValue(adminSession)

    const res = await get(
      `?page=2&pageSize=10&action=booking.cancel&outcome=cancelled&targetType=booking&actorUserId=${actorId}`,
    )

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.page).toBe(2)
    expect(body.pageSize).toBe(10)
    expect(mocks.where).toHaveBeenCalledTimes(2)
    expect(mocks.offset).toHaveBeenCalledWith(10)
    expect(mocks.limit).toHaveBeenCalledWith(10)
  })

  it('refuses malformed filters and pagination before any database work', async () => {
    mocks.getSession.mockResolvedValue(adminSession)

    for (const query of [
      '?page=0',
      '?pageSize=101',
      '?action=not.an.action',
      '?outcome=unknown',
      '?targetType=secret',
      `?actorUserId=${'x'.repeat(10)}`,
    ]) {
      expect((await get(query)).status).toBe(400)
    }
    expect(mocks.select).not.toHaveBeenCalled()
  })

  it('returns an empty page with an unchanged total when the page is out of range', async () => {
    mocks.getSession.mockResolvedValue(operationsSession)
    rowsResponse = []

    const res = await get('?page=9')
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.items).toEqual([])
    expect(body.total).toBe(1)
    expect(body.page).toBe(9)
  })

  it('retries successfully after a denied request', async () => {
    mocks.getSession.mockResolvedValueOnce(null)
    expect((await get()).status).toBe(401)

    mocks.getSession.mockResolvedValue(adminSession)
    expect((await get()).status).toBe(200)
  })
})

describe('B6.3 recordStaffActivity', () => {
  it('stores actor, time, outcome and a stable event key with no contact data', async () => {
    await recordStaffActivity({
      action: 'booking.cancel',
      outcome: 'cancelled',
      actor: { id: actorId, name: 'Fatma' },
      targetType: 'booking',
      targetId: bookingId,
      reason: 'Guest request',
      occurredAt,
    })

    expect(mocks.values).toHaveBeenCalledWith({
      eventKey: `booking.cancel:${bookingId}:${occurredAt.toISOString()}`,
      action: 'booking.cancel',
      outcome: 'cancelled',
      actorUserId: actorId,
      actorName: 'Fatma',
      targetType: 'booking',
      targetId: bookingId,
      reason: 'Guest request',
      occurredAt,
    })
    const text = JSON.stringify(mocks.values.mock.calls[0][0])
    expect(text).not.toContain('customerEmail')
    expect(text).not.toContain('guestLink')
  })

  it('uses a caller-supplied event key and ignores conflicts from a replay', async () => {
    await recordStaffActivity({
      action: 'showtime.publish',
      outcome: 'published',
      actor: { id: actorId },
      targetType: 'showtime',
      targetId: bookingId,
      eventKey: `showtime.publish:${bookingId}`,
    })

    expect(mocks.values.mock.calls[0][0].eventKey).toBe(`showtime.publish:${bookingId}`)
    expect(mocks.onConflictDoNothing).toHaveBeenCalledWith({ target: expect.anything() })
  })

  it('retries a transient append failure once with the same stable key', async () => {
    mocks.onConflictDoNothing
      .mockRejectedValueOnce(new Error('transient neon error'))
      .mockResolvedValueOnce(undefined)

    await recordStaffActivity({
      action: 'booking.cancel',
      outcome: 'cancelled',
      actor: { id: actorId },
      targetType: 'booking',
      targetId: bookingId,
      occurredAt,
    })

    expect(mocks.insert).toHaveBeenCalledTimes(2)
    expect(mocks.values).toHaveBeenCalledTimes(2)
    expect(mocks.values.mock.calls[0][0].eventKey).toBe(mocks.values.mock.calls[1][0].eventKey)
  })
})
