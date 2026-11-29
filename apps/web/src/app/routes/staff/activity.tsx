import { createFileRoute } from '@tanstack/react-router'
import { staffActivityQuery, staffActivitySearchSchema } from '@/pages/staff-activity'
import {
  StaffActivityRouteComponent,
  StaffActivityRouteError,
} from '../../ui/staff-activity-route'
import { RoutePending } from '../../ui/root-layout'

export const Route = createFileRoute('/staff/activity')({
  validateSearch: staffActivitySearchSchema,
  loaderDeps: ({ search }) => ({
    action: search.action,
    outcome: search.outcome,
    targetType: search.targetType,
    page: search.page,
    pageSize: search.pageSize,
  }),
  loader: ({ context: { queryClient }, deps }) =>
    queryClient.query({ ...staffActivityQuery(deps), staleTime: 'static' }),
  pendingComponent: RoutePending,
  errorComponent: StaffActivityRouteError,
  component: StaffActivityRouteComponent,
})
