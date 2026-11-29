import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Routes call getDb() at request time and requireStaff calls auth getSession().
// Mock both boundaries so the suite needs no DATABASE_URL and never reaches Neon.
const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  select: vi.fn(),
  from: vi.fn(),
  where: vi.fn(),
  limit: vi.fn(),
  update: vi.fn(),
  set: vi.fn(),
  returning: vi.fn(),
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
  getDb: () => ({
    select: mocks.select,
    update: mocks.update,
    insert: mocks.insert,
  }),
}))

import { app } from '../../app.js'

const bookingId = '66666666-6666-4666-8666-666666666666'
const reference = `bkg_${'e'.repeat(32)}`
const showtimeId = '77777777-7777-4777-8777-777777777777'
const startsAt = new Date('2026-12-05T10:00:00.000Z')
const now = new Date('2026-12-05T09:00:00.000Z')

const operationsSession = {
  user: { id: 'ops-1', role: 'operations' },
  session: { id: 'session-ops' },
}
const adminSession = {
  user: { id: 'admin-1', role: 'admin' },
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

type Row = {
  id: string
  reference: string
  status: 'confirmed' | 'cancelled' | 'no_show'
  startsAt: Date
  arrivedAt: Date | null
  arrivedByUserId: string | null
  paidAt: Date | null
  paidByUserId: string | null
  noShowAt: Date | null
  noShowByUserId: string | null
  idempotencyResponse: unknown
}

const confirmedRow: Row = {
  id: bookingId,
  reference,
  status: 'confirmed',
  startsAt,
  arrivedAt: null,
  arrivedByUserId: null,
  paidAt: null,
  paidByUserId: null,
  noShowAt: null,
  noShowByUserId: null,
  idempotencyResponse: {
    id: bookingId,
    reference,
    showtimeId,
    filmTitle: 'Cairo Nights',
    startsAt: startsAt.toISOString(),
    auditoriumName: 'Hall 1',
    seatLabels: ['A1'],
    seatIds: ['aaaa0000-0000-4000-8000-000000000001'],
    unitPricePiastres: 2500,
    totalPiastres: 2500,
  },
}

function post(action: string, id: string = bookingId) {
  return app.request(`/staff/bookings/${id}/${action}`, { method: 'POST' })
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  mocks.select.mockReturnValue({ from: mocks.from })
  mocks.from.mockReturnValue({ where: mocks.where })
  mocks.where.mockReturnValue({ limit: mocks.limit, returning: mocks.returning })
  mocks.limit.mockResolvedValue([confirmedRow])
  mocks.update.mockReturnValue({ set: mocks.set })
  mocks.set.mockReturnValue({ where: mocks.where })
  mocks.returning.mockResolvedValue([{ id: bookingId }])
  mocks.insert.mockReturnValue({ values: mocks.values })
  mocks.values.mockReturnValue({ onConflictDoNothing: mocks.onConflictDoNothing })
  mocks.onConflictDoNothing.mockResolvedValue(undefined)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('B6.2 staff attendance writes', () => {
  it.each(['arrival', 'payment', 'no-show'])(
    'refuses anonymous, banned and unknown-role sessions for %s before any database work',
    async (action) => {
      mocks.getSession.mockResolvedValueOnce(null)
      expect((await post(action)).status).toBe(401)
      mocks.getSession.mockResolvedValueOnce(bannedSession)
      expect((await post(action)).status).toBe(403)
      mocks.getSession.mockResolvedValueOnce(wrongRoleSession)
      expect((await post(action)).status).toBe(403)

      expect(mocks.select).not.toHaveBeenCalled()
      expect(mocks.update).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['operations', operationsSession, 'ops-1'],
    ['admin', adminSession, 'admin-1'],
  ])('lets %s record an arrival with a compare-and-swap', async (_role, session, actorId) => {
    mocks.getSession.mockResolvedValue(session)

    const res = await post('arrival')
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toEqual({
      id: bookingId,
      reference,
      arrivedAt: now.toISOString(),
      arrivedByUserId: actorId,
    })
    expect(JSON.stringify(body)).not.toContain('customerEmail')
    expect(mocks.set).toHaveBeenCalledWith({ arrivedAt: now, arrivedByUserId: actorId })
    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(mocks.values).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'booking.arrival',
        outcome: 'arrived',
        actorUserId: actorId,
        targetType: 'booking',
        targetId: bookingId,
        occurredAt: now,
      }),
    )
  })

  it('replays the original arrival byte-identically and never rewrites the actor', async () => {
    mocks.getSession.mockResolvedValue(adminSession)
    mocks.limit.mockResolvedValueOnce([
      { ...confirmedRow, arrivedAt: now, arrivedByUserId: 'ops-1' },
    ])

    const res = await post('arrival')

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      id: bookingId,
      reference,
      arrivedAt: now.toISOString(),
      arrivedByUserId: 'ops-1',
    })
    expect(mocks.update).not.toHaveBeenCalled()
    // A replay repairs a possibly missing audit row using the stored instant.
    expect(mocks.values).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'booking.arrival',
        actorUserId: 'ops-1',
        targetId: bookingId,
        occurredAt: now,
      }),
    )
  })

  it('records payment independently of arrival and replays it', async () => {
    mocks.getSession.mockResolvedValue(operationsSession)

    const first = await post('payment')
    const firstBody = await first.json()
    expect(first.status).toBe(200)
    expect(firstBody).toEqual({
      id: bookingId,
      reference,
      paidAt: now.toISOString(),
      paidByUserId: 'ops-1',
    })
    expect(mocks.set).toHaveBeenCalledWith({ paidAt: now, paidByUserId: 'ops-1' })
    expect(mocks.values).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'booking.payment',
        outcome: 'paid',
        actorUserId: 'ops-1',
        targetId: bookingId,
        occurredAt: now,
      }),
    )

    mocks.limit.mockResolvedValueOnce([
      { ...confirmedRow, paidAt: now, paidByUserId: 'ops-1' },
    ])
    const replay = await post('payment')
    expect(await replay.json()).toEqual(firstBody)
    expect(mocks.update).toHaveBeenCalledTimes(1)
  })

  it('allows payment after a no-show but refuses it for a cancelled booking', async () => {
    mocks.getSession.mockResolvedValue(operationsSession)
    mocks.limit.mockResolvedValueOnce([{ ...confirmedRow, status: 'no_show' }])
    expect((await post('payment')).status).toBe(200)

    mocks.limit.mockResolvedValueOnce([{ ...confirmedRow, status: 'cancelled' }])
    const cancelled = await post('payment')
    expect(cancelled.status).toBe(409)
    expect(await cancelled.json()).toEqual({ error: 'booking_not_payable' })
    expect(mocks.update).toHaveBeenCalledTimes(1)
  })

  it('refuses a no-show a millisecond before the start and accepts it at the start', async () => {
    mocks.getSession.mockResolvedValue(operationsSession)
    expect((await post('no-show')).status).toBe(409)

    vi.setSystemTime(startsAt)
    const res = await post('no-show')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      id: bookingId,
      reference,
      status: 'no_show',
      noShowAt: startsAt.toISOString(),
      noShowByUserId: 'ops-1',
    })
    expect(mocks.set).toHaveBeenCalledWith({
      status: 'no_show',
      noShowAt: startsAt,
      noShowByUserId: 'ops-1',
    })
    expect(mocks.values).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'booking.no_show',
        outcome: 'no_show',
        actorUserId: 'ops-1',
        targetId: bookingId,
        occurredAt: startsAt,
      }),
    )
  })

  it('refuses a no-show when an arrival exists and replays an already recorded one', async () => {
    mocks.getSession.mockResolvedValue(adminSession)
    mocks.limit.mockResolvedValueOnce([
      { ...confirmedRow, arrivedAt: now, arrivedByUserId: 'ops-1' },
    ])
    const arrived = await post('no-show')
    expect(arrived.status).toBe(409)
    expect(await arrived.json()).toEqual({ error: 'booking_already_arrived' })

    mocks.limit.mockResolvedValueOnce([
      { ...confirmedRow, status: 'no_show', noShowAt: startsAt, noShowByUserId: 'admin-1' },
    ])
    expect(await post('no-show')).toEqual(expect.objectContaining({ status: 200 }))
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('reports the winner when a compare-and-swap loses a race', async () => {
    mocks.getSession.mockResolvedValue(operationsSession)
    mocks.returning.mockResolvedValueOnce([])
    mocks.limit
      .mockResolvedValueOnce([confirmedRow])
      .mockResolvedValueOnce([{ ...confirmedRow, arrivedAt: now, arrivedByUserId: 'admin-1' }])

    const res = await post('arrival')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      id: bookingId,
      reference,
      arrivedAt: now.toISOString(),
      arrivedByUserId: 'admin-1',
    })
  })

  it('reports the winner when a payment compare-and-swap loses a race', async () => {
    mocks.getSession.mockResolvedValue(adminSession)
    mocks.returning.mockResolvedValueOnce([])
    mocks.limit
      .mockResolvedValueOnce([confirmedRow])
      .mockResolvedValueOnce([{ ...confirmedRow, paidAt: now, paidByUserId: 'ops-1' }])

    const res = await post('payment')

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      id: bookingId,
      reference,
      paidAt: now.toISOString(),
      paidByUserId: 'ops-1',
    })
  })

  it('reports a winning arrival when a no-show compare-and-swap loses', async () => {
    mocks.getSession.mockResolvedValue(operationsSession)
    vi.setSystemTime(startsAt)
    mocks.returning.mockResolvedValueOnce([])
    mocks.limit
      .mockResolvedValueOnce([confirmedRow])
      .mockResolvedValueOnce([{ ...confirmedRow, arrivedAt: startsAt, arrivedByUserId: 'admin-1' }])

    const res = await post('no-show')

    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'booking_already_arrived' })
  })

  it('rejects a malformed id before any read and returns 404 for an unknown booking', async () => {
    mocks.getSession.mockResolvedValue(operationsSession)

    expect((await post('arrival', 'not-a-uuid')).status).toBe(400)
    expect(mocks.select).not.toHaveBeenCalled()

    mocks.limit.mockResolvedValueOnce([])
    const unknown = await post('arrival')
    expect(unknown.status).toBe(404)
    expect(await unknown.json()).toEqual({ error: 'booking_not_found' })
  })
})
