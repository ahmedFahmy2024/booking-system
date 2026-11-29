import { z } from 'zod'

/** B6.3: the same fixed vocabularies the API uses for the audit trail. */
export const ACTIVITY_ACTIONS = [
  'booking.cancel',
  'booking.arrival',
  'booking.payment',
  'booking.no_show',
  'showtime.create',
  'showtime.publish',
  'showtime.price_change',
  'showtime.cancel',
  'staff.invite',
  'staff.role_change',
  'staff.deactivate',
  'staff.reactivate',
  'delivery.resend',
] as const
export const ACTIVITY_OUTCOMES = [
  'created',
  'cancelled',
  'arrived',
  'paid',
  'no_show',
  'published',
  'repriced',
  'role_changed',
  'deactivated',
  'reactivated',
  'invited',
  'resent',
] as const
export const ACTIVITY_TARGET_TYPES = ['booking', 'showtime', 'staff'] as const

/** URL-owned filters and pagination. Empty values mean "no filter". */
export const staffActivitySearchSchema = z.object({
  action: z.union([z.literal(''), z.enum(ACTIVITY_ACTIONS)]).default(''),
  outcome: z.union([z.literal(''), z.enum(ACTIVITY_OUTCOMES)]).default(''),
  targetType: z.union([z.literal(''), z.enum(ACTIVITY_TARGET_TYPES)]).default(''),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
})
export type StaffActivitySearch = z.output<typeof staffActivitySearchSchema>

/** Fixed, credential-free projection of an activity row. */
export const activityItemSchema = z.object({
  id: z.uuid(),
  action: z.enum(ACTIVITY_ACTIONS),
  outcome: z.enum(ACTIVITY_OUTCOMES),
  actorUserId: z.string().nullable(),
  actorName: z.string().nullable(),
  targetType: z.enum(ACTIVITY_TARGET_TYPES),
  targetId: z.string(),
  reason: z.string().nullable(),
  occurredAt: z.string(),
})
export type ActivityItem = z.output<typeof activityItemSchema>

export const staffActivityListSchema = z.object({
  items: z.array(activityItemSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  pageCount: z.number().int(),
})
export type StaffActivityList = z.output<typeof staffActivityListSchema>

export function staffActivityQueryString(search: StaffActivitySearch): string {
  const params = new URLSearchParams({
    page: String(search.page),
    pageSize: String(search.pageSize),
  })
  if (search.action) params.set('action', search.action)
  if (search.outcome) params.set('outcome', search.outcome)
  if (search.targetType) params.set('targetType', search.targetType)
  return params.toString()
}

/** Machine values become locale keys without shipping English copy into the UI. */
export function activityLabelKey(
  prefix: 'action' | 'outcome' | 'target',
  value: string,
): string {
  const suffix = value
    .split(/[._]/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')
  return `${prefix}${suffix}`
}
