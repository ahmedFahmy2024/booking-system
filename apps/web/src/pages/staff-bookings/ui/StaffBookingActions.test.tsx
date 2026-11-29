import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '@/shared/api'
import type { StaffBookingDetail } from '../model/staff-bookings'
import { StaffBookingActions } from './StaffBookingActions'

const mocks = vi.hoisted(() => ({
  useStaffArrival: vi.fn(),
  useStaffPayment: vi.fn(),
  useStaffNoShow: vi.fn(),
}))

vi.mock('../model/useStaffAttendance', () => ({
  useStaffArrival: mocks.useStaffArrival,
  useStaffPayment: mocks.useStaffPayment,
  useStaffNoShow: mocks.useStaffNoShow,
}))

const past = new Date(Date.now() - 60 * 60_000).toISOString()
const future = new Date(Date.now() + 60 * 60_000).toISOString()

function booking(overrides: Partial<StaffBookingDetail> = {}): StaffBookingDetail {
  return {
    kind: 'cinema',
    id: '77777777-7777-4777-8777-777777777777',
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
    guestLinkDelivery: {
      status: 'accepted',
      deliveredAt: null,
      acceptedAt: '2026-11-29T10:00:00.000Z',
      attempts: 1,
    },
    guestLinkExpiresAt: null,
    showtimeId: '44444444-4444-4444-8444-444444444444',
    showtimeStatus: 'published',
    unitPricePiastres: 2500,
    totalPiastres: 2500,
    filmTitle: 'Cairo Nights',
    startsAt: past,
    auditoriumName: 'Hall 1',
    seatLabels: ['A1'],
    ...overrides,
  } as StaffBookingDetail
}

const mutation = () => ({ mutate: vi.fn(), isPending: false })

describe('StaffBookingActions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.useStaffArrival.mockReturnValue(mutation())
    mocks.useStaffPayment.mockReturnValue(mutation())
    mocks.useStaffNoShow.mockReturnValue(mutation())
  })

  it('offers all three actions for an unattended confirmed booking from start', () => {
    render(<StaffBookingActions booking={booking()} />)
    expect(screen.getByRole('button', { name: 'تسجيل الوصول' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'تسجيل الدفع في المكان' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'تحديد كغياب' })).toBeTruthy()
  })

  it('hides no-show before start and after an arrival', () => {
    const { unmount } = render(<StaffBookingActions booking={booking({ startsAt: future })} />)
    expect(screen.queryByRole('button', { name: 'تحديد كغياب' })).toBeNull()
    unmount()

    render(<StaffBookingActions booking={booking({ arrivedAt: past, arrivedByUserId: 'ops-1' })} />)
    expect(screen.queryByRole('button', { name: 'تسجيل الوصول' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'تحديد كغياب' })).toBeNull()
    expect(screen.getByRole('button', { name: 'تسجيل الدفع في المكان' })).toBeTruthy()
  })

  it('requires explicit confirmation for a no-show and can keep the booking', () => {
    render(<StaffBookingActions booking={booking()} />)
    fireEvent.click(screen.getByRole('button', { name: 'تحديد كغياب' }))
    expect(screen.getByText('هل تريد تحديد هذا الحجز كغياب؟ لا يمكن التراجع عن ذلك.')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'الاحتفاظ بالحجز' }))
    expect(screen.queryByRole('button', { name: 'تأكيد الغياب' })).toBeNull()
  })

  it('sends the three writes through their mutations', () => {
    const arrival = mutation()
    const payment = mutation()
    const noShow = mutation()
    mocks.useStaffArrival.mockReturnValue(arrival)
    mocks.useStaffPayment.mockReturnValue(payment)
    mocks.useStaffNoShow.mockReturnValue(noShow)

    render(<StaffBookingActions booking={booking()} />)
    const id = booking().id
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الوصول' }))
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدفع في المكان' }))
    expect(arrival.mutate).toHaveBeenCalledWith(id, expect.any(Object))
    expect(payment.mutate).toHaveBeenCalledWith(id, expect.any(Object))

    fireEvent.click(screen.getByRole('button', { name: 'تحديد كغياب' }))
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الغياب' }))
    expect(noShow.mutate).toHaveBeenCalledWith(id, expect.any(Object))
  })

  it('shows a localized conflict message without changing the booking state', () => {
    const arrival = {
      mutate: vi.fn((_id: string, options: { onError?: (error: unknown) => void }) => {
        options.onError?.(new ApiRequestError('x', 409, 'booking_already_arrived', {}))
      }),
      isPending: false,
    }
    mocks.useStaffArrival.mockReturnValue(arrival)

    render(<StaffBookingActions booking={booking()} />)
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الوصول' }))
    expect(screen.getByRole('alert').textContent).toContain('تم تسجيل وصول هذا الحجز بالفعل.')
    expect(arrival.mutate).toHaveBeenCalledTimes(1)
  })
})
