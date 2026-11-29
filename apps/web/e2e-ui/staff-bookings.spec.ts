import { expect, test, type Page, type Route } from '@playwright/test'

/** B6.1 browser evidence: a stubbed API on the real Vite proxy, so no staff session or live data is used. */

const BOOKING_ID = '77777777-7777-4777-8777-777777777777'
const OTHER_ID = '77777777-7777-4777-8777-777777777778'
const SHOWTIME_ID = '44444444-4444-4444-8444-444444444444'

const item = (id: string, reference: string) => ({
  id,
  reference,
  status: id === OTHER_ID ? 'cancelled' : 'confirmed',
  customerName: 'Ahmed',
  customerEmail: 'ahmed@example.com',
  filmTitle: 'Cairo Nights',
  serviceName: null,
  startsAt: '2026-12-01T16:00:00.000Z',
  auditoriumName: 'Hall 1',
  seatCount: 2,
  unitPricePiastres: 2500,
  totalPiastres: 5000,
  cancelledAt: null,
  arrivedAt: null,
  arrivedByUserId: null,
  paidAt: null,
  paidByUserId: null,
  noShowAt: null,
  noShowByUserId: null,
})

const filters = {
  films: [{ id: '11111111-1111-4111-8111-111111111111', title: 'Cairo Nights' }],
  showtimes: [
    {
      id: SHOWTIME_ID,
      filmTitle: 'Cairo Nights',
      startsAt: '2026-12-01T16:00:00.000Z',
      auditoriumName: 'Hall 1',
      status: 'published',
    },
  ],
}

const detail = {
  id: BOOKING_ID,
  reference: 'bkg_1',
  status: 'confirmed',
  customerName: 'Ahmed',
  customerEmail: 'ahmed@example.com',
  cancelledAt: null,
  cancelledByUserId: null,
  cancellationReason: null,
  arrivedAt: null,
  arrivedByUserId: null,
  paidAt: null,
  paidByUserId: null,
  noShowAt: null,
  noShowByUserId: null,
  guestLinkSent: true,
  guestLinkExpiresAt: '2026-12-08T16:00:00.000Z',
  guestLinkDelivery: {
    status: 'accepted',
    deliveredAt: null,
    acceptedAt: '2026-11-29T10:00:00.000Z',
    attempts: 1,
  },
  showtimeId: SHOWTIME_ID,
  showtimeStatus: 'published',
  unitPricePiastres: 2500,
  totalPiastres: 5000,
  filmTitle: 'Cairo Nights',
  startsAt: '2026-12-01T16:00:00.000Z',
  auditoriumName: 'Hall 1',
  seatLabels: ['A1', 'A2'],
}

const occupancy = {
  showtimeId: SHOWTIME_ID,
  filmTitle: 'Cairo Nights',
  startsAt: '2026-12-01T16:00:00.000Z',
  auditoriumName: 'Hall 1',
  status: 'published',
  totalSeats: 3,
  outOfServiceSeats: 1,
  bookedSeats: 1,
  availableSeats: 1,
  occupancyPercent: 50,
}

function listBody(reference: string | null, status: string | null) {
  const referenceRow =
    reference === 'gate'
      ? 'bkg_gate'
      : reference === 'bkg_2'
        ? 'bkg_2'
        : null
  if (referenceRow) {
    return {
      items: [item(OTHER_ID, referenceRow)],
      total: 1,
      page: 1,
      pageSize: 20,
      pageCount: 1,
    }
  }
  const items =
    status === 'cancelled'
      ? [item(OTHER_ID, 'bkg_2')]
      : [item(BOOKING_ID, 'bkg_1'), item(OTHER_ID, 'bkg_2')]
  return { items, total: items.length, page: 1, pageSize: 20, pageCount: 1 }
}

async function stubList(page: Page, gate?: PromiseWithResolvers<void>) {
  const seen: URL[] = []
  await page.route('**/api/staff/bookings**', async (route: Route) => {
    const url = new URL(route.request().url())
    seen.push(url)
    const reference = url.searchParams.get('reference')
    if (reference === 'gate' && gate) await gate.promise
    return route.fulfill({ json: listBody(reference, url.searchParams.get('status')) })
  })
  await page.route('**/api/staff/bookings/*', (route) => {
    const id = route.request().url().split('/').pop()
    if (id === BOOKING_ID) return route.fulfill({ json: detail })
    return route.fulfill({ status: 404, json: { error: 'booking_not_found' } })
  })
  await page.route('**/api/staff/bookings/filters', (route) => route.fulfill({ json: filters }))
  await page.route('**/api/staff/showtimes/*/occupancy', (route) =>
    route.fulfill({ json: occupancy }),
  )
  return seen
}

async function english(page: Page) {
  await page.addInitScript(() => localStorage.setItem('app-locale', 'en'))
}

test('defaults filters in the URL and restores them on back, forward and reload', async ({ page }) => {
  await english(page)
  const seen = await stubList(page)
  await page.goto('/staff/bookings')

  await expect(page.getByRole('heading', { name: 'Cinema bookings', level: 1 })).toBeVisible()
  expect(new URL(page.url()).searchParams.get('period')).toBe('upcoming')
  expect(new URL(page.url()).searchParams.get('status')).toBe('all')
  expect(new URL(page.url()).searchParams.get('page')).toBe('1')
  await expect(page.getByText('bkg_1')).toBeVisible()

  await page.getByLabel('Booking reference').fill('bkg_2')
  await page.getByLabel('Status').selectOption('cancelled')
  await page.getByRole('button', { name: 'Apply search' }).click()
  await expect(page.getByText('bkg_2')).toBeVisible()
  await expect(page.getByText('bkg_1')).toHaveCount(0)
  const filteredUrl = page.url()
  expect(new URL(filteredUrl).searchParams.get('reference')).toBe('bkg_2')
  expect(new URL(filteredUrl).searchParams.get('status')).toBe('cancelled')
  expect(seen.at(-1)?.searchParams.get('reference')).toBe('bkg_2')
  expect(seen.at(-1)?.searchParams.get('status')).toBe('cancelled')

  await page.goBack()
  await expect(page.getByText('bkg_1')).toBeVisible()
  expect(new URL(page.url()).searchParams.get('reference')).toBe('')
  await page.goForward()
  expect(page.url()).toBe(filteredUrl)
  await expect(page.getByText('bkg_2')).toBeVisible()
  await page.reload()
  expect(page.url()).toBe(filteredUrl)
  await expect(page.getByText('bkg_2')).toBeVisible()
})

test('keeps the current rows visible while a filtered replacement loads', async ({ page }) => {
  await english(page)
  const gate = Promise.withResolvers<void>()
  await stubList(page, gate)
  await page.goto('/staff/bookings')
  await expect(page.getByText('bkg_1')).toBeVisible()

  await page.getByLabel('Booking reference').fill('gate')
  await page.getByRole('button', { name: 'Apply search' }).click()
  await expect(page.getByText('bkg_1')).toBeVisible()
  await expect(page.getByText('bkg_gate')).toHaveCount(0)
  gate.resolve()
  await expect(page.getByText('bkg_gate')).toBeVisible()
  await expect(page.getByText('bkg_1')).toHaveCount(0)
})

test('opens a frozen detail with occupancy and returns to the same filtered list', async ({ page }) => {
  await english(page)
  await stubList(page)
  const listUrl = '/staff/bookings?reference=bkg_1&status=all&period=all&page=2&pageSize=20'
  await page.goto(listUrl)
  await page.getByRole('link', { name: 'Cairo Nights — bkg_1' }).click()

  await expect(page.getByRole('heading', { name: 'Booking details', level: 1 })).toBeVisible()
  await expect(page.getByText('A1، A2', { exact: true })).toBeVisible()
  await expect(page.getByText('ahmed@example.com')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Showtime occupancy' })).toBeVisible()
  await expect(page.getByText('Occupancy 50%')).toBeVisible()
  expect(new URL(page.url()).searchParams.get('reference')).toBe('bkg_1')
  expect(new URL(page.url()).searchParams.get('page')).toBe('2')

  await page.getByRole('link', { name: 'Back to bookings' }).click()
  expect(page.url()).toContain('/staff/bookings?')
  const backParams = new URL(page.url()).searchParams
  const expectedParams = new URL('http://localhost' + listUrl).searchParams
  expect(backParams.get('reference')).toBe(expectedParams.get('reference'))
  expect(backParams.get('status')).toBe(expectedParams.get('status'))
  expect(backParams.get('period')).toBe(expectedParams.get('period'))
  expect(backParams.get('page')).toBe(expectedParams.get('page'))
  expect(backParams.get('pageSize')).toBe(expectedParams.get('pageSize'))
  await expect(page.getByText('bkg_1')).toBeVisible()
})

test('a malformed booking id gets the same localized not-found state', async ({ page }) => {
  await english(page)
  await stubList(page)
  await page.goto('/staff/bookings/not-a-uuid')
  await expect(page.getByRole('alert')).toContainText('This booking does not exist.')
  await expect(page.getByRole('heading', { name: 'Booking details' })).toHaveCount(0)
})

test('shows a localized not-found state and recovers on retry', async ({ page }) => {
  await english(page)
  await stubList(page)
  let found = false
  await page.route('**/api/staff/bookings/*', (route) => {
    if (route.request().url().includes('/filters')) return route.fallback()
    return found
      ? route.fulfill({ json: detail })
      : route.fulfill({ status: 404, json: { error: 'booking_not_found' } })
  })
  await page.goto(`/staff/bookings/${BOOKING_ID}`)

  const alert = page.getByRole('alert')
  await expect(alert).toContainText('This booking does not exist.')
  found = true
  await alert.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('heading', { name: 'Booking details', level: 1 })).toBeVisible()
  await expect(alert).toHaveCount(0)
})

/** B6.2: mutable detail plus write stubs; the invalidation refetch sees committed state. */
async function stubAttendance(page: Page, noShowStatus: number = 200) {
  await stubList(page)
  let currentDetail: Record<string, unknown> = { ...detail }
  const writes: string[] = []
  await page.route('**/api/staff/bookings/*', (route) => {
    const url = route.request().url()
    if (url.includes('/filters') || /\/(arrival|payment|no-show)$/.test(url)) return route.fallback()
    return route.fulfill({ json: currentDetail })
  })
  const action = (name: string, patch: Record<string, unknown>, status = 200) =>
    page.route(`**/api/staff/bookings/*/${name}`, async (route) => {
      writes.push(`${route.request().method()} ${name}`)
      if (status === 200) currentDetail = { ...currentDetail, ...patch }
      await route.fulfill({
        status,
        json:
          status === 200
            ? { id: BOOKING_ID, reference: 'bkg_1', ...patch }
            : { error: 'booking_already_arrived' },
      })
    })
  const recordedAt = new Date(Date.now() - 60_000).toISOString()
  await action('arrival', { arrivedAt: recordedAt, arrivedByUserId: 'ops-1' })
  await action('payment', { paidAt: recordedAt, paidByUserId: 'admin-1' })
  await action(
    'no-show',
    { status: 'no_show', noShowAt: recordedAt, noShowByUserId: 'ops-1' },
    noShowStatus,
  )
  return {
    writes,
    setDetail: (patch: Record<string, unknown>) => {
      currentDetail = { ...currentDetail, ...patch }
    },
  }
}

test('records arrival and payment independently from the detail screen', async ({ page }) => {
  await english(page)
  const { writes } = await stubAttendance(page)
  await page.goto(`/staff/bookings/${BOOKING_ID}`)

  await expect(page.getByRole('button', { name: 'Record arrival' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Record venue payment' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Mark no-show' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Record arrival' }).click()
  await expect(page.getByText('Arrived at')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Record arrival' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Record venue payment' })).toBeVisible()

  await page.getByRole('button', { name: 'Record venue payment' }).click()
  await expect(page.getByText('Paid at')).toBeVisible()
  expect(writes).toEqual(['POST arrival', 'POST payment'])
})

test('marks a no-show only after explicit confirmation and shows a localized conflict', async ({ page }) => {
  await english(page)
  const { writes, setDetail } = await stubAttendance(page)
  setDetail({ startsAt: new Date(Date.now() - 3_600_000).toISOString() })
  await page.goto(`/staff/bookings/${BOOKING_ID}`)

  await page.getByRole('button', { name: 'Mark no-show' }).click()
  await expect(page.getByText('Mark this booking as a no-show? This cannot be undone.')).toBeVisible()
  await page.getByRole('button', { name: 'Keep booking' }).click()
  await expect(page.getByRole('button', { name: 'Confirm no-show' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Mark no-show' }).click()
  await page.getByRole('button', { name: 'Confirm no-show' }).click()
  await expect(page.getByText('No-show', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('Marked no-show at')).toBeVisible()
  expect(writes).toEqual(['POST no-show'])
})

test('a refused no-show keeps the panel open with a localized error', async ({ page }) => {
  await english(page)
  const { setDetail } = await stubAttendance(page, 409)
  setDetail({ startsAt: new Date(Date.now() - 3_600_000).toISOString() })
  await page.goto(`/staff/bookings/${BOOKING_ID}`)

  await page.getByRole('button', { name: 'Mark no-show' }).click()
  await page.getByRole('button', { name: 'Confirm no-show' }).click()
  await expect(page.getByRole('alert')).toContainText('This booking has already been marked as arrived.')
  await expect(page.getByRole('button', { name: 'Confirm no-show' })).toBeVisible()
})

/** B7.3: the resend is an unauthenticated-body POST to the bookings slice. */
async function stubDelivery(page: Page, status = 200) {
  await stubList(page)
  let currentDetail: Record<string, unknown> = { ...detail }
  const writes: string[] = []
  await page.route('**/api/staff/bookings/*', (route) => {
    if (route.request().url().includes('/filters')) return route.fallback()
    return route.fulfill({ json: currentDetail })
  })
  await page.route('**/api/bookings/*/guest-link/resend', async (route) => {
    writes.push(`${route.request().method()} ${route.request().url()}`)
    if (status === 200) {
      currentDetail = {
        ...currentDetail,
        guestLinkDelivery: {
          status: 'delivered',
          deliveredAt: '2026-11-29T10:05:00.000Z',
          acceptedAt: detail.guestLinkDelivery.acceptedAt,
          attempts: 2,
        },
      }
      return route.fulfill({ status, json: { id: BOOKING_ID, sent: true } })
    }
    return route.fulfill({ status, json: { error: 'guest_link_expired' } })
  })
  return { writes, state: () => currentDetail }
}

test('shows delivery status and resends the same link without changing the booking', async ({ page }) => {
  await english(page)
  const { writes, state } = await stubDelivery(page)
  await page.goto(`/staff/bookings/${BOOKING_ID}`)

  await expect(page.getByRole('heading', { name: 'Guest link delivery' })).toBeVisible()
  await expect(page.getByText('Accepted by the provider')).toBeVisible()
  await page.getByRole('button', { name: 'Resend the same link' }).click()
  await expect(page.getByText(/Delivery status: Delivered/)).toBeVisible()

  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatch(new RegExp(`^POST .*/api/bookings/${BOOKING_ID}/guest-link/resend$`))
  await expect(page.getByText('A1، A2')).toBeVisible()
  await expect(page.getByText('Occupancy 50%')).toBeVisible()
  expect(state().guestLinkExpiresAt).toBe(detail.guestLinkExpiresAt)
  expect(state().status).toBe('confirmed')
  expect(await page.content()).not.toContain('gl_')
})

test('a refused resend shows a localized Arabic error and leaves the booking intact', async ({ page }) => {
  const { writes, state } = await stubDelivery(page, 409)
  await page.goto(`/staff/bookings/${BOOKING_ID}`)

  await page.getByRole('button', { name: 'إعادة إرسال الرابط نفسه' }).click()
  await expect(page.getByRole('alert')).toContainText('انتهت صلاحية الرابط الخاص')
  expect(writes).toHaveLength(1)
  expect(state().guestLinkExpiresAt).toBe(detail.guestLinkExpiresAt)
  expect(state().guestLinkDelivery).toEqual(detail.guestLinkDelivery)
  expect(state().status).toBe('confirmed')
})
