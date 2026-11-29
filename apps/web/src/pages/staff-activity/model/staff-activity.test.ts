import { describe, expect, it } from 'vitest'
import {
  activityLabelKey,
  staffActivityQueryString,
  staffActivitySearchSchema,
  staffActivityListSchema,
} from './staff-activity'

const item = {
  id: '33333333-3333-4333-8333-333333333333',
  action: 'booking.cancel',
  outcome: 'cancelled',
  actorUserId: '11111111-1111-4111-8111-111111111111',
  actorName: 'Fatma',
  targetType: 'booking',
  targetId: '22222222-2222-4222-8222-222222222222',
  reason: 'Guest request',
  occurredAt: '2026-12-01T10:00:00.000Z',
}

describe('B6.3 staff activity model', () => {
  it('defaults empty filters and the first page', () => {
    expect(staffActivitySearchSchema.parse({})).toEqual({
      action: '',
      outcome: '',
      targetType: '',
      page: 1,
      pageSize: 20,
    })
  })

  it('rejects values outside the API vocabulary and bounds', () => {
    for (const bad of [
      { action: 'booking.delete' },
      { outcome: 'unknown' },
      { targetType: 'guest' },
      { page: 0 },
      { pageSize: 101 },
    ]) {
      expect(staffActivitySearchSchema.safeParse(bad).success).toBe(false)
    }
  })

  it('omits empty filters from the query string and keeps valid ones', () => {
    const empty = staffActivitySearchSchema.parse({})
    expect(staffActivityQueryString(empty)).toBe('page=1&pageSize=20')

    const filtered = staffActivitySearchSchema.parse({
      action: 'booking.cancel',
      outcome: 'cancelled',
      page: 2,
    })
    expect(staffActivityQueryString(filtered)).toBe(
      'page=2&pageSize=20&action=booking.cancel&outcome=cancelled',
    )
  })

  it('maps machine values to locale keys without contact fields', () => {
    expect(activityLabelKey('action', 'booking.no_show')).toBe('actionBookingNoShow')
    expect(activityLabelKey('outcome', 'role_changed')).toBe('outcomeRoleChanged')
    expect(activityLabelKey('target', 'showtime')).toBe('targetShowtime')

    const parsed = staffActivityListSchema.parse({
      items: [item],
      total: 1,
      page: 1,
      pageSize: 20,
      pageCount: 1,
    })
    expect(parsed.items[0]).toEqual(item)
    expect(JSON.stringify(parsed)).not.toContain('eventKey')
  })
})
