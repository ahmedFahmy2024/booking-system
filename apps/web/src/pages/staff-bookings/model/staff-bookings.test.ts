import { describe, expect, it } from 'vitest'
import { ApiRequestError } from '@/shared/api'
import {
  staffArrivalResponseSchema,
  staffAttendanceErrorKey,
  staffBookingDetailSchema,
  staffBookingErrorKey,
  staffBookingListSchema,
  staffBookingsQueryString,
  staffBookingsSearchSchema,
  staffFiltersSchema,
  staffNoShowResponseSchema,
  staffOccupancySchema,
  staffPaymentResponseSchema,
  staffResendResponseSchema,
  staffDeliveryErrorKey,
} from './staff-bookings'

const BOOKING_ID = '77777777-7777-4777-8777-777777777777'
const SHOWTIME_ID = '44444444-4444-4444-8444-444444444444'
const FILM_ID = '11111111-1111-4111-8111-111111111111'

const listBody = {
  items: [
    {
      id: BOOKING_ID,
      reference: 'bkg_1',
      status: 'confirmed',
      customerName: 'Ahmed',
      customerEmail: 'ahmed@example.com',
      filmTitle: 'Cairo Nights',
      serviceName: null,
      startsAt: '2026-12-01T16:00:00.000Z',
      auditoriumName: 'A1',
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
    },
  ],
  total: 1,
  page: 1,
  pageSize: 20,
  pageCount: 1,
}

const detailCommon = {
  id: BOOKING_ID,
  reference: 'bkg_1',
  status: 'cancelled',
  customerName: 'Ahmed',
  customerEmail: 'ahmed@example.com',
  cancelledAt: '2026-11-27T11:00:00.000Z',
  cancelledByUserId: 'admin-1',
  cancellationReason: 'Guest request',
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
  showtimeStatus: 'cancelled',
  unitPricePiastres: 2500,
  totalPiastres: 5000,
}

describe('staff bookings boundary model', () => {
  it('defaults all URL filters to upcoming first-page results', () => {
    expect(staffBookingsSearchSchema.parse({})).toEqual({
      reference: '',
      filmId: '',
      showtimeId: '',
      status: 'all',
      period: 'upcoming',
      page: 1,
      pageSize: 20,
    })
    expect(staffBookingsSearchSchema.parse({ page: '3', pageSize: '10' }).page).toBe(3)
  })

  it('rejects invalid ids and out-of-range pages before a request', () => {
    expect(() => staffBookingsSearchSchema.parse({ filmId: 'bad' })).toThrow()
    expect(() => staffBookingsSearchSchema.parse({ page: 0 })).toThrow()
    expect(() => staffBookingsSearchSchema.parse({ pageSize: 101 })).toThrow()
  })

  it('serialises only supplied filters into the API query', () => {
    const search = staffBookingsSearchSchema.parse({
      reference: 'bkg_1',
      filmId: FILM_ID,
      status: 'cancelled',
      period: 'all',
      page: 2,
      pageSize: 10,
    })
    const params = new URLSearchParams(staffBookingsQueryString(search))
    expect(params.get('reference')).toBe('bkg_1')
    expect(params.get('filmId')).toBe(FILM_ID)
    expect(params.get('showtimeId')).toBeNull()
    expect(params.get('status')).toBe('cancelled')
    expect(params.get('period')).toBe('all')
    expect(params.get('page')).toBe('2')
    expect(params.get('pageSize')).toBe('10')
  })

  it('parses the list, filters, detail and occupancy responses', () => {
    expect(staffBookingListSchema.parse(listBody).total).toBe(1)
    expect(() => staffBookingListSchema.parse({ ...listBody, total: '1' })).toThrow()
    expect(
      staffFiltersSchema.parse({
        films: [{ id: FILM_ID, title: 'Cairo Nights' }],
        showtimes: [
          { id: SHOWTIME_ID, filmTitle: 'Cairo Nights', startsAt: '2026-12-01T16:00:00.000Z', auditoriumName: 'A1', status: 'published' },
        ],
      }).films,
    ).toHaveLength(1)
    expect(
      staffBookingDetailSchema.parse({
        ...detailCommon,
        filmTitle: 'Cairo Nights',
        startsAt: '2026-12-01T16:00:00.000Z',
        auditoriumName: 'A1',
        seatLabels: ['A1', 'A2'],
      }).kind,
    ).toBe('cinema')
    expect(
      staffBookingDetailSchema.parse({ ...detailCommon, serviceName: 'Haircut', startsAt: '2026-12-01T16:00:00.000Z' }).kind,
    ).toBe('legacy')
    expect(
      staffOccupancySchema.parse({
        showtimeId: SHOWTIME_ID,
        filmTitle: 'Cairo Nights',
        startsAt: '2026-12-01T16:00:00.000Z',
        auditoriumName: 'A1',
        status: 'published',
        totalSeats: 3,
        outOfServiceSeats: 1,
        bookedSeats: 1,
        availableSeats: 1,
        occupancyPercent: 50,
      }).occupancyPercent,
    ).toBe(50)
  })

  it('maps only known API codes to localized message keys', () => {
    expect(staffBookingErrorKey(new ApiRequestError('x', 404, 'booking_not_found', {}), 'detailLoadError')).toBe('bookingNotFound')
    expect(staffBookingErrorKey(new ApiRequestError('x', 409, 'showtime_not_ready', {}), 'detailLoadError')).toBe('showtimeNotReady')
    expect(staffBookingErrorKey(new Error('boom'), 'loadError')).toBe('loadError')
  })

  it('parses the fixed attendance write responses', () => {
    expect(
      staffArrivalResponseSchema.parse({
        id: BOOKING_ID,
        reference: 'bkg_1',
        arrivedAt: '2026-12-01T16:00:00.000Z',
        arrivedByUserId: 'ops-1',
      }).arrivedByUserId,
    ).toBe('ops-1')
    expect(
      staffPaymentResponseSchema.parse({
        id: BOOKING_ID,
        reference: 'bkg_1',
        paidAt: '2026-12-01T16:00:00.000Z',
        paidByUserId: 'admin-1',
      }).paidByUserId,
    ).toBe('admin-1')
    expect(
      staffNoShowResponseSchema.parse({
        id: BOOKING_ID,
        reference: 'bkg_1',
        status: 'no_show',
        noShowAt: '2026-12-01T16:00:00.000Z',
        noShowByUserId: 'ops-1',
      }).status,
    ).toBe('no_show')
    expect(() => staffArrivalResponseSchema.parse({ ...listBody.items[0] })).toThrow()
  })

  it('maps attendance conflict codes and defaults unknown failures', () => {
    expect(staffAttendanceErrorKey(new ApiRequestError('x', 409, 'booking_already_arrived', {}))).toBe('bookingAlreadyArrived')
    expect(staffAttendanceErrorKey(new ApiRequestError('x', 409, 'showtime_not_started', {}))).toBe('showtimeNotStarted')
    expect(staffAttendanceErrorKey(new ApiRequestError('x', 409, 'booking_no_show', {}))).toBe('bookingNoShow')
    expect(staffAttendanceErrorKey(new ApiRequestError('x', 409, 'booking_not_confirmed', {}))).toBe('bookingNotConfirmed')
    expect(staffAttendanceErrorKey(new ApiRequestError('x', 409, 'booking_not_payable', {}))).toBe('bookingNotPayable')
    expect(staffAttendanceErrorKey(new Error('boom'))).toBe('attendanceFailed')
  })

  it('parses a delivery projection and the fixed resend response', () => {
    expect(
      staffBookingDetailSchema.parse({ ...detailCommon, filmTitle: 'Cairo', startsAt: detailCommon.guestLinkExpiresAt, auditoriumName: 'A', seatLabels: [] })
        .guestLinkDelivery.status,
    ).toBe('accepted')
    expect(staffResendResponseSchema.parse({ id: BOOKING_ID, sent: true })).toEqual({
      id: BOOKING_ID,
      sent: true,
    })
    expect(() => staffResendResponseSchema.parse({ id: BOOKING_ID, sent: false })).toThrow()
    expect(() =>
      staffBookingDetailSchema.parse({
        ...detailCommon,
        guestLinkDelivery: { status: 'unknown' },
        filmTitle: 'Cairo',
        startsAt: detailCommon.guestLinkExpiresAt,
        auditoriumName: 'A',
        seatLabels: [],
      }),
    ).toThrow()
  })

  it('maps resend codes without surfacing raw error text', () => {
    expect(staffDeliveryErrorKey(new ApiRequestError('x', 409, 'guest_link_expired', {}))).toBe('guestLinkExpired')
    expect(staffDeliveryErrorKey(new ApiRequestError('x', 500, 'guest_link_unavailable', {}))).toBe('guestLinkUnavailable')
    expect(staffDeliveryErrorKey(new Error('boom https://example.com'))).toBe('resendFailed')
  })
})
