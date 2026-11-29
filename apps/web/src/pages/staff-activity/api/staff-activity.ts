import { request } from '@/shared/api'
import {
  staffActivityListSchema,
  staffActivityQueryString,
  type StaffActivitySearch,
} from '../model/staff-activity'

/** Every response is parsed at the boundary; the session cookie authenticates. */
export function getStaffActivity(search: StaffActivitySearch) {
  return request(`/staff/activity?${staffActivityQueryString(search)}`).then((body) =>
    staffActivityListSchema.parse(body),
  )
}
