import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { neon } from '@neondatabase/serverless'

/**
 * B8.3 gate G2: drive the existing booking invariants over HTTPS through a
 * deployed Free Worker while the isolated booking_system_test database stays
 * authoritative. This script never imports the local app: every write under
 * test goes through the Worker's /api/* route, while the fixed-ID fixture is
 * seeded and removed directly on the isolated unpooled connection.
 *
 * Run with `npm run verify:booking-g2 -- --env-file=.env.test` style loading
 * (the npm script supplies .env.test) and G2_WORKER_URL set to the g2 Worker.
 * No credential, token, recipient or raw response body is printed.
 */
const workerUrl = process.env.G2_WORKER_URL
if (!workerUrl) throw new Error('G2_WORKER_URL is not set')
const parsedWorker = new URL(workerUrl)
if (parsedWorker.protocol !== 'https:' || !parsedWorker.hostname.endsWith('.workers.dev')) {
  throw new Error('Refusing to rehearse: G2_WORKER_URL must be an https workers.dev origin')
}
const origin = parsedWorker.origin

const databaseUrl = process.env.DATABASE_URL_UNPOOLED
if (!databaseUrl) throw new Error('DATABASE_URL_UNPOOLED is not set; load .env.test')
const target = new URL(databaseUrl)
if (
  target.pathname !== '/booking_system_test' ||
  target.hostname.includes('-pooler')
) {
  throw new Error('Refusing to rehearse: unpooled URL is not the isolated booking_system_test database')
}
const sql = neon(databaseUrl)

const stamp = randomUUID().slice(0, 8)
const id = () => randomUUID()
const filmId = id()
const auditoriums = [id(), id(), id(), id()]
const seatIds = Array.from({ length: 12 }, () => id())
const showtimes = [id(), id(), id(), id(), id(), id()]
const [competingShowtime, closed, open, replay, priced, race] = showtimes
const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString()

// Distinct auditoriums and far-apart instants keep the partial exclusion
// constraint out of the fixture. Each showtime freezes two selectable seats.
const seatFor = (index: number) => seatIds[index]!
const auditoriumFor = (index: number) => auditoriums[index]!

function snapshot(auditoriumId: string, name: string, seats: string[]) {
  return JSON.stringify({
    auditoriumId,
    auditoriumName: name,
    seats: seats.map((seatId, position) => ({
      id: seatId,
      rowLabel: 'A',
      seatNumber: position + 1,
      aisleAfter: false,
      outOfService: false,
    })),
  })
}

interface ApiResult {
  status: number
  body: Record<string, unknown>
  raw: string
  headers: Headers
}

async function api(
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
): Promise<ApiResult> {
  const response = await fetch(`${origin}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      Origin: origin,
      'x-forwarded-for': options.headers?.['x-forwarded-for'] ?? '198.51.100.10',
      ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...options.headers,
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  })
  const raw = await response.text()
  let body: Record<string, unknown> = {}
  try {
    const value: unknown = JSON.parse(raw)
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      body = value as Record<string, unknown>
    }
  } catch {
    // Non-JSON responses are still reported by status; no raw body is logged.
  }
  return { status: response.status, body, raw, headers: response.headers }
}

async function confirm(input: {
  showtimeId: string
  seatIds: string[]
  customerEmail: string
  key: string
  ip: string
  quotedUnitPricePiastres?: number
}) {
  return api('/api/bookings/confirm', {
    method: 'POST',
    headers: {
      'Idempotency-Key': input.key,
      'x-forwarded-for': input.ip,
    },
    body: {
      showtimeId: input.showtimeId,
      seatIds: input.seatIds,
      customerEmail: input.customerEmail,
      ...(input.quotedUnitPricePiastres === undefined
        ? {}
        : { quotedUnitPricePiastres: input.quotedUnitPricePiastres }),
    },
  })
}

async function count(sqlText: string, values: string[]): Promise<number> {
  const rows = (await sql.query(sqlText, values)) as Array<{ total: string | number }>
  return Number(rows[0]?.total ?? 0)
}

async function bookingCount(showtimeId: string) {
  return count('SELECT count(*)::text AS total FROM bookings WHERE showtime_id = $1', [showtimeId])
}

async function activeBookingCount(showtimeId: string) {
  return count(
    'SELECT count(*)::text AS total FROM bookings WHERE showtime_id = $1 AND status = $2',
    [showtimeId, 'confirmed'],
  )
}

async function claimCount(showtimeId: string) {
  return count(
    'SELECT count(*)::text AS total FROM booking_seats WHERE showtime_id = $1',
    [showtimeId],
  )
}

async function mailCount(reference: string) {
  return count(
    'SELECT count(*)::text AS total FROM mail_messages WHERE delivery_key = $1',
    [`guest-link/${reference}`],
  )
}

const startInstant = Date.now()

async function seed() {
  await sql`DELETE FROM films WHERE id = ${filmId}`
  await sql`
    INSERT INTO films (id, title, duration_minutes, synopsis, poster_url)
    VALUES (${filmId}, ${`G2 فيلم ${stamp}`}, 120, 'Gate G2 fixture', NULL)
  `
  for (let index = 0; index < auditoriums.length; index += 1) {
    await sql`INSERT INTO auditoriums (id, name) VALUES (${auditoriumFor(index)}, ${`G2 Screen ${index + 1}`})`
  }
  for (let index = 0; index < seatIds.length; index += 1) {
    await sql`
      INSERT INTO seats (id, auditorium_id, row_label, seat_number, aisle_after, is_out_of_service)
      VALUES (${seatFor(index)}, ${auditoriumFor(index % auditoriums.length)}, 'A', ${Math.floor(index / auditoriums.length) + 1}, false, false)
    `
  }
  const starts = [1440, 14, 16, 2880, 4320, 5760]
  for (let index = 0; index < showtimes.length; index += 1) {
    const start = minutesFromNow(starts[index]!)
    const end = new Date(new Date(start).getTime() + 135 * 60_000).toISOString()
    const auditoriumIndex = index % auditoriums.length
    const auditorium = auditoriumFor(auditoriumIndex)
    const seats = [seatFor(index * 2), seatFor(index * 2 + 1)]
    await sql`
      INSERT INTO showtimes
        (id, film_id, auditorium_id, starts_at, occupancy_ends_at, status, price_piastres, layout_snapshot)
      VALUES (
        ${showtimes[index]!}, ${filmId}, ${auditorium}, ${start}, ${end},
        'published', 2500, ${snapshot(auditorium, `G2 Screen ${auditoriumIndex + 1}`, seats)}::jsonb
      )
    `
  }
}

async function cleanup() {
  for (const showtimeId of showtimes) {
    await sql`DELETE FROM staff_activity WHERE target_id = ${showtimeId}`
  }
  await sql`DELETE FROM mail_messages WHERE delivery_key LIKE ${`guest-link/g2-${stamp}-%`}`
  await sql`DELETE FROM booking_seats WHERE showtime_id IN (${showtimes[0]!}, ${showtimes[1]!}, ${showtimes[2]!}, ${showtimes[3]!}, ${showtimes[4]!}, ${showtimes[5]!})`
  await sql`DELETE FROM bookings WHERE showtime_id IN (${showtimes[0]!}, ${showtimes[1]!}, ${showtimes[2]!}, ${showtimes[3]!}, ${showtimes[4]!}, ${showtimes[5]!})`
  await sql`DELETE FROM showtimes WHERE id IN (${showtimes[0]!}, ${showtimes[1]!}, ${showtimes[2]!}, ${showtimes[3]!}, ${showtimes[4]!}, ${showtimes[5]!})`
  await sql`DELETE FROM seats WHERE auditorium_id IN (${auditoriums[0]!}, ${auditoriums[1]!}, ${auditoriums[2]!}, ${auditoriums[3]!})`
  await sql`DELETE FROM auditoriums WHERE id IN (${auditoriums[0]!}, ${auditoriums[1]!}, ${auditoriums[2]!}, ${auditoriums[3]!})`
  await sql`DELETE FROM films WHERE id = ${filmId}`
}

const summary: Record<string, unknown> = { workerOrigin: origin, targetDatabase: 'booking_system_test' }

try {
  await cleanup()
  await seed()

  const health = await api('/api/health')
  assert.equal(health.status, 200, 'Worker health did not reach Hono')
  summary.healthStatus = health.status

  const competingResults = await Promise.all([
    confirm({
      showtimeId: competingShowtime,
      seatIds: [seatFor(0)!],
      customerEmail: `g2-${stamp}-a@example.com`,
      key: randomUUID(),
      ip: '198.51.100.20',
    }),
    confirm({
      showtimeId: competingShowtime,
      seatIds: [seatFor(0)!],
      customerEmail: `g2-${stamp}-b@example.com`,
      key: randomUUID(),
      ip: '198.51.100.21',
    }),
  ])
  summary.competingStatuses = competingResults.map((result) => result.status).sort()
  assert.deepEqual(summary.competingStatuses, [201, 409])
  const winner = competingResults.find((result) => result.status === 201)!
  const reference = String(winner.body.reference)
  assert.equal(await bookingCount(competingShowtime), 1, 'competing claims left more than one booking')
  assert.equal(await claimCount(competingShowtime), 1, 'competing claims left more than one claim')
  assert.equal(await mailCount(reference), 1, 'the winning booking must have one queued mail row')

  const multi = await confirm({
    showtimeId: competingShowtime,
    seatIds: [seatFor(0)!, seatFor(1)!],
    customerEmail: `g2-${stamp}-c@example.com`,
    key: randomUUID(),
    ip: '198.51.100.22',
  })
  assert.equal(multi.status, 409)
  assert.equal(multi.body.error, 'seat_unavailable')
  assert.ok((multi.body.availableSeatIds as string[]).includes(seatFor(1)!))
  assert.equal(await bookingCount(competingShowtime), 1, 'a partial booking was written on conflict')
  assert.equal(await claimCount(competingShowtime), 1, 'a partial claim was written on conflict')
  summary.multiSeatStatus = multi.status

  const tooLate = await confirm({
    showtimeId: closed,
    seatIds: [seatFor(2)!],
    customerEmail: `g2-${stamp}-late@example.com`,
    key: randomUUID(),
    ip: '198.51.100.23',
  })
  assert.equal(tooLate.status, 409)
  assert.equal(tooLate.body.error, 'booking_closed')
  const inTime = await confirm({
    showtimeId: open,
    seatIds: [seatFor(4)!],
    customerEmail: `g2-${stamp}-open@example.com`,
    key: randomUUID(),
    ip: '198.51.100.24',
  })
  assert.equal(inTime.status, 201)
  assert.equal(await bookingCount(closed), 0, 'a booking was written after the cutoff')
  summary.cutoffStatuses = [tooLate.status, inTime.status]

  const replayKey = randomUUID()
  const firstReplay = await confirm({
    showtimeId: replay,
    seatIds: [seatFor(6)!, seatFor(7)!],
    customerEmail: `g2-${stamp}-replay@example.com`,
    key: replayKey,
    ip: '198.51.100.25',
  })
  assert.equal(firstReplay.status, 201)
  const replayResult = await confirm({
    showtimeId: replay,
    seatIds: [seatFor(6)!, seatFor(7)!],
    customerEmail: `g2-${stamp}-replay@example.com`,
    key: replayKey,
    ip: '198.51.100.26',
  })
  assert.equal(replayResult.status, 201)
  assert.equal(replayResult.raw, firstReplay.raw, 'an idempotent replay changed the response body')
  assert.equal(await bookingCount(replay), 1)
  assert.equal(await claimCount(replay), 2)
  assert.equal(await mailCount(String(firstReplay.body.reference)), 1)
  const keyConflict = await confirm({
    showtimeId: replay,
    seatIds: [seatFor(6)!],
    customerEmail: `g2-${stamp}-different@example.com`,
    key: replayKey,
    ip: '198.51.100.27',
  })
  assert.equal(keyConflict.status, 409)
  assert.equal(keyConflict.body.error, 'idempotency_key_conflict')
  summary.idempotency = { replayIdentical: true, conflictStatus: keyConflict.status }

  const staleQuote = await confirm({
    showtimeId: priced,
    seatIds: [seatFor(8) ?? seatFor(0)!],
    customerEmail: `g2-${stamp}-quote@example.com`,
    key: randomUUID(),
    ip: '198.51.100.28',
    quotedUnitPricePiastres: 1,
  })
  assert.equal(staleQuote.status, 409)
  assert.equal(staleQuote.body.error, 'price_changed')
  assert.equal(staleQuote.body.unitPricePiastres, 2500)
  summary.priceConflictStatus = staleQuote.status

  // B5.4/B5.5: an admin cancellation races a fresh confirmation on the same
  // showtime through the Worker. Postgres arbitrates; no active booking remains.
  const signIn = await api('/api/auth/sign-in/email', {
    method: 'POST',
    headers: { 'x-forwarded-for': '198.51.100.29' },
    body: { email: 'b46-e2e-admin@example.com', password: 'B46E2EPass123!' },
  })
  assert.equal(signIn.status, 200, 'the isolated admin could not sign in through the Worker')
  const cookieLines = signIn.headers.getSetCookie()
  const sessionCookieLine = cookieLines.find((line) => line.includes('better-auth.session_token='))
  const cookieMatch = sessionCookieLine
    ? /(?:__Secure-)?better-auth\.session_token=[^;]+/.exec(sessionCookieLine)
    : null
  assert.ok(cookieMatch, `the Worker sign-in returned no session cookie (cookie lines: ${cookieLines.length})`)
  // Production Workers use the __Secure- cookie name; echo the exact name the
  // Worker set instead of assuming the local development cookie name.
  const cookie = cookieMatch[0]
  const raceConfirm = confirm({
    showtimeId: race,
    seatIds: [seatFor(10) ?? seatFor(0)!],
    customerEmail: `g2-${stamp}-race@example.com`,
    key: randomUUID(),
    ip: '198.51.100.30',
  })
  const raceCancel = api(`/api/admin/showtimes/${race}/cancel`, {
    method: 'POST',
    headers: { Cookie: cookie, 'x-forwarded-for': '198.51.100.31' },
    body: { reason: 'B8.3 G2 cancellation race' },
  })
  const [confirmed, cancelled] = await Promise.all([raceConfirm, raceCancel])
  summary.raceStatuses = [confirmed.status, cancelled.status].sort()
  assert.equal(
    await activeBookingCount(race),
    0,
    `a cancellation race left an active booking; statuses=${JSON.stringify(summary.raceStatuses)} confirmError=${String(confirmed.body.error ?? '')} cancelError=${String(cancelled.body.error ?? '')}`,
  )
  const [showtimeState] = (await sql`
    SELECT status FROM showtimes WHERE id = ${race}
  `) as Array<{ status: string }>
  assert.equal(showtimeState?.status, 'cancelled')
  const freshAfterCancel = await confirm({
    showtimeId: race,
    seatIds: [seatFor(0)!],
    customerEmail: `g2-${stamp}-after@example.com`,
    key: randomUUID(),
    ip: '198.51.100.32',
  })
  assert.equal(freshAfterCancel.status, 404)
  summary.cancellationRace = { activeBookings: 0, freshConfirmStatus: freshAfterCancel.status }

  summary.confirmWindow = {
    from: new Date(startInstant).toISOString(),
    to: new Date().toISOString(),
  }
  console.log(JSON.stringify(summary))
} finally {
  await cleanup()
}
