import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  select: vi.fn(),
  send: vi.fn(),
}))

vi.mock('../../db/index.js', () => ({
  getDb: () => ({ select: mocks.select }),
}))

vi.mock('../mail/index.js', () => ({
  sendMailWithOutcome: mocks.send,
}))

import { notifyCancelledGuests } from './cancellation-notice.js'

const showtimeId = '44444444-4444-4444-8444-444444444444'
const cancelledAt = new Date('2030-07-15T16:00:00.000Z')
const earlier = new Date('2030-07-15T15:00:00.000Z')

function frozen(reference: string) {
  return {
    id: `booking-${reference}`,
    reference,
    showtimeId,
    filmTitle: 'فيلم <تجريبي>',
    startsAt: cancelledAt.toISOString(),
    auditoriumName: 'القاعة ١',
    seatLabels: ['A1', 'A2'],
    seatIds: ['seat-1', 'seat-2'],
    unitPricePiastres: 2500,
    totalPiastres: 5000,
  }
}

function queueRows(rows: unknown[]) {
  mocks.select.mockImplementationOnce(() => ({
    from: () => ({ where: () => Promise.resolve(rows) }),
  }))
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.send.mockResolvedValue({ accepted: true, providerMessageId: 'provider-1' })
})

describe('showtime-cancellation guest notices', () => {
  it('notifies only bookings cancelled by this event with stable per-booking keys', async () => {
    queueRows([
      {
        reference: 'bkg_1',
        customerEmail: 'guest1@example.com',
        cancelledAt,
        outcome: frozen('bkg_1'),
      },
      {
        reference: 'bkg_2',
        customerEmail: 'guest2@example.com',
        cancelledAt,
        outcome: frozen('bkg_2'),
      },
      {
        reference: 'bkg_0',
        customerEmail: 'old@example.com',
        cancelledAt: earlier,
        outcome: frozen('bkg_0'),
      },
    ])

    const summary = await notifyCancelledGuests({
      showtimeId,
      cancelledAt,
      reason: 'عطل <المشروع>',
    })

    expect(summary).toEqual({ recipients: 2, accepted: 2, failed: 0, skipped: 0 })
    expect(mocks.send).toHaveBeenCalledTimes(2)
    const first = mocks.send.mock.calls[0]![0] as Record<string, unknown>
    expect(first).toMatchObject({
      to: 'guest1@example.com',
      kind: 'showtime-cancellation',
      locale: 'ar-EG',
      deliveryKey: `showtime-cancellation/${showtimeId}/bkg_1`,
    })
    expect(first.text as string).toContain('عطل <المشروع>')
    expect(first.text as string).toContain('القاعة ١')
    expect(first.text as string).not.toContain('gl_')
    expect(first.html as string).toContain('dir="rtl"')
    expect((mocks.send.mock.calls[1]![0] as Record<string, unknown>).deliveryKey).toBe(
      `showtime-cancellation/${showtimeId}/bkg_2`,
    )
  })

  it('skips cancelled history without a frozen cinema outcome', async () => {
    queueRows([
      {
        reference: 'legacy',
        customerEmail: 'legacy@example.com',
        cancelledAt,
        outcome: null,
      },
    ])

    const summary = await notifyCancelledGuests({ showtimeId, cancelledAt, reason: 'maintenance' })

    expect(summary).toEqual({ recipients: 1, accepted: 0, failed: 0, skipped: 1 })
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('isolates a per-recipient failure without leaking contact details to logs', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.send
      .mockRejectedValueOnce(new Error('adapter exploded'))
      .mockResolvedValueOnce({ accepted: true, providerMessageId: 'provider-2' })
    queueRows([
      {
        reference: 'bkg_1',
        customerEmail: 'guest1@example.com',
        cancelledAt,
        outcome: frozen('bkg_1'),
      },
      {
        reference: 'bkg_2',
        customerEmail: 'guest2@example.com',
        cancelledAt,
        outcome: frozen('bkg_2'),
      },
    ])

    const summary = await notifyCancelledGuests({ showtimeId, cancelledAt, reason: 'maintenance' })

    expect(summary).toEqual({ recipients: 2, accepted: 1, failed: 1, skipped: 0 })
    expect(mocks.send).toHaveBeenCalledTimes(2)
    expect(error).toHaveBeenCalledTimes(1)
    expect(error.mock.calls.flat().join(' ')).not.toContain('guest1@example.com')
    error.mockRestore()
  })
})
