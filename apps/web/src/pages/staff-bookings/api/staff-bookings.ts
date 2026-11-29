import { request } from '@/shared/api'
import {
  staffArrivalResponseSchema,
  staffBookingDetailSchema,
  staffBookingListSchema,
  staffFiltersSchema,
  staffNoShowResponseSchema,
  staffOccupancySchema,
  staffPaymentResponseSchema,
  staffResendResponseSchema,
  staffBookingsQueryString,
  type StaffBookingsSearch,
} from '../model/staff-bookings'

/** Every response is parsed at the boundary so the UI never trusts raw JSON. */
export function getStaffBookings(search: StaffBookingsSearch) {
  return request(`/staff/bookings?${staffBookingsQueryString(search)}`).then((body) =>
    staffBookingListSchema.parse(body),
  )
}

export function getStaffFilters() {
  return request('/staff/bookings/filters').then((body) => staffFiltersSchema.parse(body))
}

export function getStaffBooking(id: string) {
  return request(`/staff/bookings/${encodeURIComponent(id)}`).then((body) =>
    staffBookingDetailSchema.parse(body),
  )
}

export function getStaffOccupancy(showtimeId: string) {
  return request(`/staff/showtimes/${encodeURIComponent(showtimeId)}/occupancy`).then((body) =>
    staffOccupancySchema.parse(body),
  )
}

/** B6.2 writes: the session cookie authenticates; no guest credential is involved. */
export function recordStaffArrival(id: string) {
  return request(`/staff/bookings/${encodeURIComponent(id)}/arrival`, { method: 'POST' }).then(
    (body) => staffArrivalResponseSchema.parse(body),
  )
}

export function recordStaffPayment(id: string) {
  return request(`/staff/bookings/${encodeURIComponent(id)}/payment`, { method: 'POST' }).then(
    (body) => staffPaymentResponseSchema.parse(body),
  )
}

export function recordStaffNoShow(id: string) {
  return request(`/staff/bookings/${encodeURIComponent(id)}/no-show`, { method: 'POST' }).then(
    (body) => staffNoShowResponseSchema.parse(body),
  )
}

/** B7.3: the API reuses the stored link; no body and no guest credential is sent. */
export function resendGuestLink(id: string) {
  return request(`/bookings/${encodeURIComponent(id)}/guest-link/resend`, { method: 'POST' }).then(
    (body) => staffResendResponseSchema.parse(body),
  )
}
