import { expect, test, type Page, type Route } from '@playwright/test'

/** B6.3 browser evidence: a stubbed API on the real Vite proxy; no staff session or live data. */

const ACTOR_ID = '11111111-1111-4111-8111-111111111111'
const BOOKING_ID = '22222222-2222-4222-8222-222222222222'
const SHOWTIME_ID = '55555555-5555-4555-8555-555555555555'

const row = {
  id: '33333333-3333-4333-8333-333333333333',
  action: 'booking.cancel',
  outcome: 'cancelled',
  actorUserId: ACTOR_ID,
  actorName: 'Fatma',
  targetType: 'booking',
  targetId: BOOKING_ID,
  reason: 'Guest request',
  occurredAt: '2026-12-01T10:00:00.000Z',
}

const secondRow = {
  ...row,
  id: '44444444-4444-4444-8444-444444444444',
  action: 'showtime.publish',
  outcome: 'published',
  actorUserId: null,
  actorName: null,
  targetType: 'showtime',
  targetId: SHOWTIME_ID,
  reason: null,
  occurredAt: '2026-12-02T10:00:00.000Z',
}

function bodyFor(url: URL) {
  const action = url.searchParams.get('action')
  const items = action === 'booking.cancel' ? [row] : action === 'showtime.cancel' ? [] : [row, secondRow]
  const page = Number(url.searchParams.get('page') ?? '1')
  return {
    items,
    total: items.length,
    page,
    pageSize: 20,
    pageCount: 2,
  }
}

async function stubActivity(
  page: Page,
  options: { gate?: PromiseWithResolvers<void>; fail?: () => boolean } = {},
) {
  const seen: URL[] = []
  await page.route('**/api/staff/activity**', async (route: Route) => {
    const url = new URL(route.request().url())
    seen.push(url)
    const gated = Boolean(options.gate && url.searchParams.get('page') === '2')
    if (gated) await options.gate!.promise
    if (gated) return route.fulfill({ json: { ...bodyFor(url), items: [row] } })
    if (options.fail?.()) {
      return route.fulfill({ status: 500, json: { error: 'server_error' } })
    }
    return route.fulfill({ json: bodyFor(url) })
  })
  return seen
}

async function english(page: Page) {
  await page.addInitScript(() => localStorage.setItem('app-locale', 'en'))
}

test('defaults filters in the URL and restores them on back, forward and reload', async ({ page }) => {
  await english(page)
  const seen = await stubActivity(page)
  await page.goto('/staff/activity')

  await expect(page.getByRole('heading', { name: 'Staff activity log', level: 1 })).toBeVisible()
  expect(new URL(page.url()).searchParams.get('page')).toBe('1')
  await expect(page.getByText('Fatma')).toBeVisible()
  await expect(page.getByText('Guest request')).toBeVisible()
  await expect(page.getByText('Unknown staff member')).toBeVisible()

  await page.getByLabel('Action').selectOption('booking.cancel')
  await page.getByLabel('Outcome').selectOption('cancelled')
  await page.getByRole('button', { name: 'Apply filters' }).click()
  const filteredUrl = page.url()
  expect(new URL(filteredUrl).searchParams.get('action')).toBe('booking.cancel')
  expect(new URL(filteredUrl).searchParams.get('outcome')).toBe('cancelled')
  expect(seen.at(-1)?.searchParams.get('action')).toBe('booking.cancel')
  await expect(page.getByRole('cell', { name: /Showtime/ })).toHaveCount(0)

  await page.goBack()
  await expect(page.getByRole('cell', { name: 'Publish showtime' })).toBeVisible()
  await page.goForward()
  expect(page.url()).toBe(filteredUrl)
  await page.reload()
  expect(page.url()).toBe(filteredUrl)
})

test('keeps current rows visible while a filtered replacement loads', async ({ page }) => {
  await english(page)
  const gate = Promise.withResolvers<void>()
  await stubActivity(page, { gate })
  await page.goto('/staff/activity')
  await expect(page.getByRole('cell', { name: 'Publish showtime' })).toBeVisible()

  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByRole('cell', { name: 'Publish showtime' })).toBeVisible()
  gate.resolve()
  await expect(page.getByRole('cell', { name: 'Cancel booking' })).toBeVisible()
})

test('recovers from a failed read with the route retry button', async ({ page }) => {
  await english(page)
  let failing = true
  await stubActivity(page, { fail: () => failing })
  await page.goto('/staff/activity')

  const alert = page.getByRole('alert')
  await expect(alert).toContainText('Could not load the activity log.')
  failing = false
  await alert.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('heading', { name: 'Staff activity log', level: 1 })).toBeVisible()
  await expect(alert).toHaveCount(0)
})

test('shows a localized empty state for a filter with no entries', async ({ page }) => {
  await english(page)
  await stubActivity(page)
  await page.goto('/staff/activity?action=showtime.cancel')

  await expect(page.getByText('No activity matches these filters.')).toBeVisible()
  await expect(page.getByRole('table')).toHaveCount(0)
})

test('renders the Arabic log in RTL', async ({ page }) => {
  await stubActivity(page)
  await page.addInitScript(() => localStorage.setItem('app-locale', 'ar-EG'))
  await page.goto('/staff/activity')

  await expect(page.getByRole('heading', { name: 'سجل أنشطة الموظفين', level: 1 })).toBeVisible()
  expect(await page.locator('html').getAttribute('dir')).toBe('rtl')
  await expect(page.getByText('Fatma')).toBeVisible()
})
