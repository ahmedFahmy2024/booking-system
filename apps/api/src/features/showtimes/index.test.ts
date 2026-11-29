import { PgDialect } from 'drizzle-orm/pg-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getDb: vi.fn(),
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  batch: vi.fn(),
  notifyCancelledGuests: vi.fn(),
}))

vi.mock('../../auth.js', () => ({
  webUrl: 'http://localhost:5173',
  auth: {
    api: { getSession: mocks.getSession },
    handler: vi.fn(),
  },
}))

vi.mock('../../db/index.js', () => ({
  getDb: () => {
    mocks.getDb()
    return {
      select: mocks.select,
      insert: mocks.insert,
      update: mocks.update,
      delete: mocks.delete,
      batch: mocks.batch,
    }
  },
}))

vi.mock('./cancellation-notice.js', () => ({
  notifyCancelledGuests: mocks.notifyCancelledGuests,
}))

import { app } from '../../app.js'

const FILM_ID = '11111111-1111-4111-8111-111111111111'
const AUDITORIUM_ID = '22222222-2222-4222-8222-222222222222'
const SHOWTIME_ID = '44444444-4444-4444-8444-444444444444'

const adminSession = {
  user: { id: 'admin-1', role: 'admin', banned: false },
  session: { id: 'session-1' },
}

type ChainMethod<T> = (...args: unknown[]) => Chain<T>
interface Chain<T> extends PromiseLike<T> {
  calls: Record<string, unknown[][]>
  from: ChainMethod<T>
  where: ChainMethod<T>
  orderBy: ChainMethod<T>
  limit: ChainMethod<T>
  set: ChainMethod<T>
  values: ChainMethod<T>
  returning: ChainMethod<T>
}

/** A Drizzle builder is a thenable chain; record method arguments for assertions. */
function chain<T>(result: T): Chain<T> {
  const promise = Promise.resolve(result)
  const calls: Record<string, unknown[][]> = {}
  const node: Record<string, unknown> = {
    calls,
    then: promise.then.bind(promise),
    catch: promise.catch.bind(promise),
    finally: promise.finally.bind(promise),
  }
  for (const method of [
    'from',
    'where',
    'orderBy',
    'limit',
    'set',
    'values',
    'returning',
    'onConflictDoNothing',
  ]) {
    node[method] = (...args: unknown[]) => {
      ;(calls[method] ??= []).push(args)
      return node
    }
  }
  return node as unknown as Chain<T>
}

const seatRows = [
  {
    id: '33333333-3333-4333-8333-333333333331',
    rowLabel: 'A',
    seatNumber: 1,
    aisleAfter: true,
    isOutOfService: false,
  },
  {
    id: '33333333-3333-4333-8333-333333333332',
    rowLabel: 'A',
    seatNumber: 2,
    aisleAfter: false,
    isOutOfService: true,
  },
]

const startsAt = new Date('2026-07-15T16:00:00.000Z')
const occupancyEndsAt = new Date('2026-07-15T18:15:00.000Z')

function showtimeRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: SHOWTIME_ID,
    filmId: FILM_ID,
    auditoriumId: AUDITORIUM_ID,
    startsAt,
    occupancyEndsAt,
    status: 'draft',
    pricePiastres: 0,
    layoutSnapshot: null,
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    updatedAt: new Date('2026-07-01T00:00:00.000Z'),
    ...overrides,
  }
}

function showtimeView(row: ReturnType<typeof showtimeRow>) {
  return {
    id: row.id,
    filmId: row.filmId,
    auditoriumId: row.auditoriumId,
    startsAt: row.startsAt.toISOString(),
    occupancyEndsAt: row.occupancyEndsAt.toISOString(),
    status: row.status,
    pricePiastres: row.pricePiastres,
    layoutSnapshot: row.layoutSnapshot,
  }
}

const createPayload = {
  filmId: FILM_ID,
  auditoriumId: AUDITORIUM_ID,
  // Cairo summer is UTC+3, so 19:00 wall clock is 16:00Z.
  startsAt: '2026-07-15T19:00',
}

function request(path: string, method = 'GET', body?: unknown) {
  return app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

const showtimeRequests = () => [
  request('/admin/showtimes'),
  request('/admin/showtimes', 'POST', createPayload),
  request(`/admin/showtimes/${SHOWTIME_ID}/publish`, 'POST', { pricePiastres: 2500 }),
  request(`/admin/showtimes/${SHOWTIME_ID}/price`, 'PATCH', { pricePiastres: 3000 }),
  request(`/admin/showtimes/${SHOWTIME_ID}/cancel`, 'POST', { reason: 'Hall maintenance' }),
]

/** Queue the four reads a publish performs: showtime, film, auditorium, seats. */
function queuePublishReads(
  current: ReturnType<typeof showtimeRow>,
  seats = seatRows,
  durationMinutes = 120,
) {
  mocks.select
    .mockImplementationOnce(() => chain([current]))
    .mockImplementationOnce(() => chain([{ durationMinutes }]))
    .mockImplementationOnce(() => chain([{ id: AUDITORIUM_ID, name: 'Main Hall' }]))
    .mockImplementationOnce(() => chain(seats))
}

const expectedSnapshot = {
  auditoriumId: AUDITORIUM_ID,
  auditoriumName: 'Main Hall',
  seats: seatRows.map((seat) => ({
    id: seat.id,
    rowLabel: seat.rowLabel,
    seatNumber: seat.seatNumber,
    aisleAfter: seat.aisleAfter,
    outOfService: seat.isOutOfService,
  })),
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.select.mockImplementation(() => chain([]))
  mocks.insert.mockImplementation(() => chain([]))
  mocks.update.mockImplementation(() => chain([]))
  mocks.delete.mockImplementation(() => chain([]))
  mocks.batch.mockResolvedValue([])
  mocks.notifyCancelledGuests.mockResolvedValue({
    recipients: 0,
    accepted: 0,
    failed: 0,
    skipped: 0,
  })
})

describe('admin showtime routes — access control', () => {
  it('returns 401 with no database work when there is no session', async () => {
    mocks.getSession.mockResolvedValue(null)

    for (const res of await Promise.all(showtimeRequests())) {
      expect(res.status).toBe(401)
      expect(await res.json()).toEqual({ error: 'authentication_required' })
    }
    expect(mocks.getDb).not.toHaveBeenCalled()
  })

  it('denies operations, banned admins and unknown roles on reads and writes', async () => {
    for (const { user, error } of [
      {
        user: { id: 'ops-1', role: 'operations', banned: false },
        error: 'forbidden',
      },
      {
        user: { id: 'admin-1', role: 'admin', banned: true },
        error: 'staff_account_inactive',
      },
      {
        user: { id: 'guest-1', role: 'customer', banned: false },
        error: 'forbidden',
      },
    ]) {
      mocks.getSession.mockResolvedValue({ user, session: { id: 's' } })

      for (const res of await Promise.all(showtimeRequests())) {
        expect(res.status).toBe(403)
        expect(await res.json()).toEqual({ error })
      }
    }
    expect(mocks.getDb).not.toHaveBeenCalled()
  })

  it('lets an active admin list showtimes as ISO instants', async () => {
    mocks.getSession.mockResolvedValue(adminSession)
    mocks.select.mockImplementation(() => chain([showtimeRow()]))

    const res = await request('/admin/showtimes')

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual([showtimeView(showtimeRow())])
  })
})

describe('admin showtime routes — draft creation', () => {
  beforeEach(() => {
    mocks.getSession.mockResolvedValue(adminSession)
  })

  it('resolves a Cairo wall clock and stores the occupancy end from film duration', async () => {
    mocks.select
      .mockImplementationOnce(() => chain([{ durationMinutes: 120 }]))
      .mockImplementationOnce(() => chain([{ id: AUDITORIUM_ID }]))
    const inserted = chain([showtimeRow()])
    mocks.insert.mockImplementation(() => inserted)

    const res = await request('/admin/showtimes', 'POST', createPayload)

    expect(res.status).toBe(201)
    expect(await res.json()).toEqual(showtimeView(showtimeRow()))
    expect(inserted.calls.values[0][0]).toEqual({
      filmId: FILM_ID,
      auditoriumId: AUDITORIUM_ID,
      startsAt,
      occupancyEndsAt,
      pricePiastres: 0,
    })
    expect(inserted.calls.values[1][0]).toMatchObject({
      action: 'showtime.create',
      outcome: 'created',
      targetType: 'showtime',
      targetId: SHOWTIME_ID,
      eventKey: `showtime.create:${SHOWTIME_ID}`,
    })
  })

  it('accepts an optional draft price and resolves a winter wall clock at UTC+2', async () => {
    mocks.select
      .mockImplementationOnce(() => chain([{ durationMinutes: 90 }]))
      .mockImplementationOnce(() => chain([{ id: AUDITORIUM_ID }]))
    const inserted = chain([showtimeRow({ pricePiastres: 1500 })])
    mocks.insert.mockImplementation(() => inserted)

    const res = await request('/admin/showtimes', 'POST', {
      ...createPayload,
      startsAt: '2026-01-15T19:00',
      pricePiastres: 1500,
    })

    expect(res.status).toBe(201)
    expect(inserted.calls.values[0][0]).toMatchObject({
      startsAt: new Date('2026-01-15T17:00:00.000Z'),
      occupancyEndsAt: new Date('2026-01-15T18:45:00.000Z'),
      pricePiastres: 1500,
    })
  })

  it('rejects a spring-forward gap wall clock before any database work', async () => {
    const res = await request('/admin/showtimes', 'POST', {
      ...createPayload,
      startsAt: '2026-04-24T00:30',
    })

    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_cairo_wall_clock' })
    expect(mocks.getDb).not.toHaveBeenCalled()
  })

  it('accepts a corrected retry after a rejected wall clock', async () => {
    const rejected = await request('/admin/showtimes', 'POST', {
      ...createPayload,
      startsAt: '2026-04-24T00:30',
    })
    expect(rejected.status).toBe(400)
    expect(mocks.getDb).not.toHaveBeenCalled()

    mocks.select
      .mockImplementationOnce(() => chain([{ durationMinutes: 120 }]))
      .mockImplementationOnce(() => chain([{ id: AUDITORIUM_ID }]))
    mocks.insert.mockImplementation(() => chain([showtimeRow()]))

    const retried = await request('/admin/showtimes', 'POST', createPayload)
    expect(retried.status).toBe(201)
    // One showtime insert plus its audit row; the rejected attempt wrote neither.
    expect(mocks.insert).toHaveBeenCalledTimes(2)
  })

  it('rejects a negative price and a malformed wall clock before any database work', async () => {
    for (const payload of [
      { ...createPayload, pricePiastres: -1 },
      { ...createPayload, startsAt: '2026-07-15 19:00' },
      { ...createPayload, filmId: 'not-a-uuid' },
    ]) {
      const res = await request('/admin/showtimes', 'POST', payload)
      expect(res.status).toBe(400)
    }
    expect(mocks.getDb).not.toHaveBeenCalled()
  })

  it('returns 404 for an unknown film or auditorium without inserting', async () => {
    mocks.select.mockImplementationOnce(() => chain([]))
    const missingFilm = await request('/admin/showtimes', 'POST', createPayload)
    expect(missingFilm.status).toBe(404)
    expect(await missingFilm.json()).toEqual({ error: 'film_not_found' })

    mocks.select
      .mockImplementationOnce(() => chain([{ durationMinutes: 120 }]))
      .mockImplementationOnce(() => chain([]))
    const missingAuditorium = await request('/admin/showtimes', 'POST', createPayload)
    expect(missingAuditorium.status).toBe(404)
    expect(await missingAuditorium.json()).toEqual({ error: 'auditorium_not_found' })
    expect(mocks.insert).not.toHaveBeenCalled()
  })

  it('maps a Postgres exclusion violation to 409 with no partial row', async () => {
    mocks.select
      .mockImplementationOnce(() => chain([{ durationMinutes: 120 }]))
      .mockImplementationOnce(() => chain([{ id: AUDITORIUM_ID }]))
    mocks.insert.mockImplementation(() => {
      // Drizzle wraps Neon errors; walk past an intermediate cause too.
      throw new Error('outer', {
        cause: new Error('drizzle wrapper', {
          cause: Object.assign(new Error('exclusion_violation'), { code: '23P01' }),
        }),
      })
    })

    const res = await request('/admin/showtimes', 'POST', createPayload)

    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'showtime_overlap' })
  })
})

describe('admin showtime routes — publishing', () => {
  beforeEach(() => {
    mocks.getSession.mockResolvedValue(adminSession)
  })

  it('requires a positive price before any database work', async () => {
    for (const pricePiastres of [0, -1, 1.5]) {
      const res = await request(`/admin/showtimes/${SHOWTIME_ID}/publish`, 'POST', {
        pricePiastres,
      })
      expect(res.status).toBe(400)
    }
    expect(mocks.getDb).not.toHaveBeenCalled()
  })

  it('accepts a corrected price after a rejected publish', async () => {
    const rejected = await request(`/admin/showtimes/${SHOWTIME_ID}/publish`, 'POST', {
      pricePiastres: 0,
    })
    expect(rejected.status).toBe(400)
    expect(mocks.getDb).not.toHaveBeenCalled()

    queuePublishReads(showtimeRow())
    mocks.update.mockImplementation(() =>
      chain([showtimeRow({ status: 'published', pricePiastres: 2500 })]),
    )

    const retried = await request(`/admin/showtimes/${SHOWTIME_ID}/publish`, 'POST', {
      pricePiastres: 2500,
    })
    expect(retried.status).toBe(200)
    expect(mocks.update).toHaveBeenCalledTimes(1)
  })

  it('publishes a draft with the snapshot and occupancy from the current duration', async () => {
    // The draft was created against a 120-minute film; the film is now 180.
    // Publishing must recompute 16:00Z + 180 + 15 = 19:15Z, not reuse the old end.
    queuePublishReads(showtimeRow(), seatRows, 180)
    const recomputedEnd = new Date('2026-07-15T19:15:00.000Z')
    const published = showtimeRow({
      status: 'published',
      pricePiastres: 2500,
      layoutSnapshot: expectedSnapshot,
      occupancyEndsAt: recomputedEnd,
    })
    const updated = chain([published])
    mocks.update.mockImplementation(() => updated)

    const res = await request(`/admin/showtimes/${SHOWTIME_ID}/publish`, 'POST', {
      pricePiastres: 2500,
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(showtimeView(published))
    expect(updated.calls.set[0][0]).toEqual({
      status: 'published',
      pricePiastres: 2500,
      layoutSnapshot: expectedSnapshot,
      occupancyEndsAt: recomputedEnd,
    })
    // The compare-and-swap guard is what stops two publishes of one draft.
    const guard = new PgDialect().sqlToQuery(updated.calls.where[0][0] as never)
    expect(guard.sql).toContain('"showtimes"."status"')
    expect(guard.params).toContain('draft')
    const activity = mocks.insert.mock.results[0].value as Chain<unknown>
    expect(activity.calls.values[0][0]).toMatchObject({
      action: 'showtime.publish',
      outcome: 'published',
      actorUserId: adminSession.user.id,
      targetType: 'showtime',
      targetId: SHOWTIME_ID,
      eventKey: `showtime.publish:${SHOWTIME_ID}`,
    })
  })

  it('returns 404 for an unknown showtime without writing', async () => {
    const res = await request(`/admin/showtimes/${SHOWTIME_ID}/publish`, 'POST', {
      pricePiastres: 2500,
    })

    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'showtime_not_found' })
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('refuses to publish a non-draft showtime', async () => {
    for (const status of ['published', 'cancelled']) {
      queuePublishReads(showtimeRow({ status }))
      const res = await request(`/admin/showtimes/${SHOWTIME_ID}/publish`, 'POST', {
        pricePiastres: 2500,
      })
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: 'invalid_status_transition' })
    }
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('refuses to publish an auditorium with no seats', async () => {
    queuePublishReads(showtimeRow(), [])

    const res = await request(`/admin/showtimes/${SHOWTIME_ID}/publish`, 'POST', {
      pricePiastres: 2500,
    })

    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'auditorium_has_no_seats' })
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('maps a competing overlapping publish to 409', async () => {
    queuePublishReads(showtimeRow())
    mocks.update.mockImplementation(() => {
      throw Object.assign(new Error('exclusion_violation'), { code: '23P01' })
    })

    const res = await request(`/admin/showtimes/${SHOWTIME_ID}/publish`, 'POST', {
      pricePiastres: 2500,
    })

    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'showtime_overlap' })
  })

  it('returns 409 when a competing publish of the same draft wins the status guard', async () => {
    queuePublishReads(showtimeRow())

    const res = await request(`/admin/showtimes/${SHOWTIME_ID}/publish`, 'POST', {
      pricePiastres: 2500,
    })

    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'invalid_status_transition' })
  })
})

describe('admin showtime routes — price changes', () => {
  beforeEach(() => {
    mocks.getSession.mockResolvedValue(adminSession)
  })

  it('changes the price of a published showtime', async () => {
    const updated = chain([showtimeRow({ status: 'published', pricePiastres: 3000 })])
    mocks.update.mockImplementation(() => updated)

    const res = await request(`/admin/showtimes/${SHOWTIME_ID}/price`, 'PATCH', {
      pricePiastres: 3000,
    })

    expect(res.status).toBe(200)
    expect(updated.calls.set[0][0]).toEqual({ pricePiastres: 3000 })
    const activity = mocks.insert.mock.results[0].value as Chain<unknown>
    expect(activity.calls.values[0][0]).toMatchObject({
      action: 'showtime.price_change',
      outcome: 'repriced',
      targetType: 'showtime',
      targetId: SHOWTIME_ID,
      eventKey: `showtime.price_change:${SHOWTIME_ID}:3000`,
    })
  })

  it('rejects a cancelled showtime and an unknown id distinctly', async () => {
    mocks.select.mockImplementationOnce(() => chain([{ id: SHOWTIME_ID }]))
    const cancelled = await request(`/admin/showtimes/${SHOWTIME_ID}/price`, 'PATCH', {
      pricePiastres: 3000,
    })
    expect(cancelled.status).toBe(409)
    expect(await cancelled.json()).toEqual({ error: 'invalid_status_transition' })

    const missing = await request(`/admin/showtimes/${SHOWTIME_ID}/price`, 'PATCH', {
      pricePiastres: 3000,
    })
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ error: 'showtime_not_found' })
  })

  it('rejects a non-positive price before any database work', async () => {
    const res = await request(`/admin/showtimes/${SHOWTIME_ID}/price`, 'PATCH', {
      pricePiastres: 0,
    })

    expect(res.status).toBe(400)
    expect(mocks.getDb).not.toHaveBeenCalled()
  })
})

describe('admin showtime routes — cancellation', () => {
  const reason = 'Projector replacement'
  const futureStart = new Date('2030-07-15T16:00:00.000Z')
  const futureRow = () =>
    showtimeRow({
      status: 'published',
      startsAt: futureStart,
      occupancyEndsAt: new Date('2030-07-15T18:15:00.000Z'),
    })
  const cancelledRow = () => ({
    ...futureRow(),
    status: 'cancelled',
    cancelledAt: new Date('2030-01-01T00:00:00.000Z'),
    cancelledByUserId: 'admin-9',
    cancellationReason: 'An earlier reason',
  })
  const cancel = (id = SHOWTIME_ID, body: unknown = { reason }) =>
    request(`/admin/showtimes/${id}/cancel`, 'POST', body)

  beforeEach(() => {
    mocks.getSession.mockResolvedValue(adminSession)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('cancels an upcoming showtime and every confirmed booking in one batch', async () => {
    mocks.select.mockImplementationOnce(() => chain([futureRow()]))
    const showtimeUpdate = chain([{ id: SHOWTIME_ID }])
    const bookingUpdate = chain([])
    const claimDelete = chain([])
    mocks.update
      .mockImplementationOnce(() => showtimeUpdate)
      .mockImplementationOnce(() => bookingUpdate)
    mocks.delete.mockImplementationOnce(() => claimDelete)
    mocks.batch.mockResolvedValueOnce([[{ id: SHOWTIME_ID }], [], []])

    const res = await cancel()

    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body).toEqual({
      id: SHOWTIME_ID,
      status: 'cancelled',
      cancelledAt: expect.any(String),
      cancelledByUserId: 'admin-1',
      cancellationReason: reason,
    })
    expect(mocks.batch).toHaveBeenCalledTimes(1)
    expect(mocks.batch.mock.calls[0][0]).toHaveLength(3)

    const expectedSet = {
      status: 'cancelled',
      cancelledAt: expect.any(Date),
      cancelledByUserId: 'admin-1',
      cancellationReason: reason,
    }
    expect(showtimeUpdate.calls.set[0][0]).toEqual(expectedSet)
    expect(bookingUpdate.calls.set[0][0]).toEqual(expectedSet)

    const dialect = new PgDialect()
    const showtimeGuard = dialect.sqlToQuery(showtimeUpdate.calls.where[0][0] as never)
    expect(showtimeGuard.sql).toContain('"showtimes"."status"')
    expect(showtimeGuard.params).toContain('draft')
    expect(showtimeGuard.params).toContain('published')
    const bookingScope = dialect.sqlToQuery(bookingUpdate.calls.where[0][0] as never)
    expect(bookingScope.sql).toContain('"bookings"."showtime_id"')
    expect(bookingScope.params).toContain(SHOWTIME_ID)
    const claimScope = dialect.sqlToQuery(claimDelete.calls.where[0][0] as never)
    expect(claimScope.sql).toContain('"booking_seats"."showtime_id"')
    expect(claimScope.params).toContain(SHOWTIME_ID)
    const activity = mocks.insert.mock.results[0].value as Chain<unknown>
    expect(activity.calls.values[0][0]).toMatchObject({
      action: 'showtime.cancel',
      outcome: 'cancelled',
      targetType: 'showtime',
      targetId: SHOWTIME_ID,
      reason,
    })
    expect(mocks.notifyCancelledGuests).toHaveBeenCalledTimes(1)
    expect(mocks.notifyCancelledGuests).toHaveBeenCalledWith({
      showtimeId: SHOWTIME_ID,
      cancelledAt: expect.any(Date),
      reason,
    })
  })

  it('reports the stored outcome byte-identically when the reason changes on retry', async () => {
    mocks.select.mockImplementation(() => chain([cancelledRow()]))

    const first = await cancel()
    const second = await cancel(SHOWTIME_ID, { reason: 'A different reason' })

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(await second.json()).toEqual(await first.clone().json())
    const body = (await first.json()) as Record<string, unknown>
    expect(body.cancelledByUserId).toBe('admin-9')
    expect(body.cancellationReason).toBe('An earlier reason')
    expect(mocks.batch).not.toHaveBeenCalled()
    expect(mocks.notifyCancelledGuests).toHaveBeenCalledTimes(2)
    for (const call of mocks.notifyCancelledGuests.mock.calls) {
      expect(call[0]).toMatchObject({
        showtimeId: SHOWTIME_ID,
        cancelledAt: cancelledRow().cancelledAt,
        reason: 'An earlier reason',
      })
    }
  })

  it('refuses a showtime that has already started without writing', async () => {
    mocks.select.mockImplementation(() => chain([showtimeRow({ status: 'published' })]))

    const res = await cancel()

    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'showtime_started' })
    expect(mocks.batch).not.toHaveBeenCalled()
    expect(mocks.notifyCancelledGuests).not.toHaveBeenCalled()
  })

  it('accepts one millisecond before the start and refuses the exact start instant', async () => {
    vi.useFakeTimers()
    const start = new Date('2030-01-01T10:00:00.000Z')
    mocks.select.mockImplementation(() =>
      chain([
        showtimeRow({
          status: 'published',
          startsAt: start,
          occupancyEndsAt: new Date(start.getTime() + 135 * 60_000),
        }),
      ]),
    )
    mocks.batch.mockResolvedValue([[{ id: SHOWTIME_ID }], [], []])

    vi.setSystemTime(new Date(start.getTime() - 1))
    const before = await cancel()
    expect(before.status).toBe(200)

    vi.setSystemTime(start)
    const exact = await cancel()
    expect(exact.status).toBe(409)
    expect(await exact.json()).toEqual({ error: 'showtime_started' })
    expect(mocks.batch).toHaveBeenCalledTimes(1)
  })

  it('validates the id and reason before any database work and retries cleanly', async () => {
    for (const body of [{}, { reason: '   ' }, { reason: 'x'.repeat(501) }]) {
      const res = await cancel(SHOWTIME_ID, body)
      expect(res.status).toBe(400)
    }
    const badId = await request('/admin/showtimes/not-a-uuid/cancel', 'POST', { reason })
    expect(badId.status).toBe(400)
    expect(mocks.getDb).not.toHaveBeenCalled()

    const missing = await cancel()
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ error: 'showtime_not_found' })

    mocks.select.mockImplementationOnce(() => chain([futureRow()]))
    mocks.batch.mockResolvedValueOnce([[{ id: SHOWTIME_ID }], [], []])
    const retried = await cancel()
    expect(retried.status).toBe(200)
    expect(mocks.batch).toHaveBeenCalledTimes(1)
    expect(mocks.notifyCancelledGuests).toHaveBeenCalledTimes(1)
  })

  it('reports the winner outcome when a competing cancellation won the status swap', async () => {
    mocks.select
      .mockImplementationOnce(() => chain([futureRow()]))
      .mockImplementationOnce(() => chain([cancelledRow()]))
    mocks.batch.mockResolvedValueOnce([[], [], []])

    const res = await cancel()

    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body).toMatchObject({
      id: SHOWTIME_ID,
      status: 'cancelled',
      cancelledByUserId: 'admin-9',
      cancellationReason: 'An earlier reason',
    })
    expect(mocks.batch).toHaveBeenCalledTimes(1)
    expect(mocks.notifyCancelledGuests).toHaveBeenCalledTimes(1)
    expect(mocks.notifyCancelledGuests).toHaveBeenCalledWith({
      showtimeId: SHOWTIME_ID,
      cancelledAt: cancelledRow().cancelledAt,
      reason: 'An earlier reason',
    })
  })

  it('still returns the stored cancellation when notices are unavailable', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.select.mockImplementationOnce(() => chain([futureRow()]))
    mocks.batch.mockResolvedValueOnce([[{ id: SHOWTIME_ID }], [], []])
    mocks.notifyCancelledGuests.mockRejectedValueOnce(new Error('mail down'))

    const res = await cancel()

    expect(res.status).toBe(200)
    expect((await res.json()) as Record<string, unknown>).toMatchObject({
      id: SHOWTIME_ID,
      status: 'cancelled',
    })
    expect(error).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })
})
