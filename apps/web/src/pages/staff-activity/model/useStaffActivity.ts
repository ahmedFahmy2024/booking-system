import { useSuspenseQuery } from '@tanstack/react-query'
import { staffActivityQuery } from '../api/staff-activity.queries'
import type { StaffActivitySearch } from './staff-activity'

/** The route loader primes this query; the page reads the same options. */
export function useStaffActivity(search: StaffActivitySearch) {
  return useSuspenseQuery(staffActivityQuery(search))
}
