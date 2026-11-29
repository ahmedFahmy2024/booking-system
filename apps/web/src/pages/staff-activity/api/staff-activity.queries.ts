import { queryOptions } from '@tanstack/react-query'
import type { StaffActivitySearch } from '../model/staff-activity'
import { getStaffActivity } from './staff-activity'

export const staffActivityKeys = {
  list: (search: StaffActivitySearch) =>
    [
      'staff-activity',
      'list',
      {
        action: search.action,
        outcome: search.outcome,
        targetType: search.targetType,
        page: search.page,
        pageSize: search.pageSize,
      },
    ] as const,
}

export const staffActivityQuery = (search: StaffActivitySearch) =>
  queryOptions({
    queryKey: staffActivityKeys.list(search),
    queryFn: () => getStaffActivity(search),
    // Keep the visible rows while a filter or page change fetches replacements.
    placeholderData: (previous) => previous,
  })
