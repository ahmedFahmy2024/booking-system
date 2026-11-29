import { PgDialect } from 'drizzle-orm/pg-core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { guestLinkDeliveryFor } from './delivery.js'

type Row = Record<string, unknown>

const state = vi.hoisted(() => ({
  rows: [] as Row[],
  conditions: [] as unknown[],
}))

vi.mock('../../db/index.js', () => ({
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: (condition: unknown) => {
          state.conditions.push(condition)
          return {
            orderBy: () => ({
              limit: async () =>
                [...state.rows].sort(
                  (a, b) =>
                    new Date(b.createdAt as string).getTime() -
                    new Date(a.createdAt as string).getTime(),
                ),
            }),
          }
        },
      }),
    }),
  }),
}))

beforeEach(() => {
  state.rows.length = 0
  state.conditions.length = 0
})

describe('guestLinkDeliveryFor (B7.3)', () => {
  it('reports none for a booking with no guest-link mail', async () => {
    expect(await guestLinkDeliveryFor('bkg_1')).toEqual({
      status: 'none',
      deliveredAt: null,
      acceptedAt: null,
      attempts: 0,
    })
  })

  it('maps provider acceptance without inventing delivery', async () => {
    state.rows.push({
      status: 'accepted',
      attempts: 1,
      acceptedAt: new Date('2026-11-29T10:00:00.000Z'),
      deliveredAt: null,
    })

    expect(await guestLinkDeliveryFor('bkg_2')).toEqual({
      status: 'accepted',
      deliveredAt: null,
      acceptedAt: '2026-11-29T10:00:00.000Z',
      attempts: 1,
    })
  })

  it('reports delivered only when the webhook stamped delivered_at', async () => {
    state.rows.push({
      status: 'accepted',
      attempts: 1,
      acceptedAt: new Date('2026-11-29T10:00:00.000Z'),
      deliveredAt: new Date('2026-11-29T10:01:00.000Z'),
    })

    expect((await guestLinkDeliveryFor('bkg_3')).status).toBe('delivered')
  })

  it('surfaces a terminal failure and escapes a base64url reference', async () => {
    state.rows.push({
      status: 'failed',
      attempts: 5,
      acceptedAt: null,
      deliveredAt: null,
    })

    expect((await guestLinkDeliveryFor('bkg_a_b')).status).toBe('failed')
    const query = new PgDialect().sqlToQuery(state.conditions[0] as never)
    expect(query.sql).toContain(`ESCAPE '\\'`)
    const pattern = query.params.map(String).find((value) => value.includes('resend-'))
    expect(pattern).toBe('guest-link/bkg\\_a\\_b/resend-%')
  })

  it('reports the newest guest-link row, not an earlier delivered one', async () => {
    state.rows.push(
      {
        status: 'accepted',
        attempts: 1,
        acceptedAt: new Date('2026-11-29T10:00:00.000Z'),
        deliveredAt: new Date('2026-11-29T10:01:00.000Z'),
        createdAt: '2026-11-29T10:00:00.000Z',
      },
      {
        status: 'accepted',
        attempts: 1,
        acceptedAt: new Date('2026-11-29T10:05:00.000Z'),
        deliveredAt: null,
        createdAt: '2026-11-29T10:05:00.000Z',
      },
    )

    expect(await guestLinkDeliveryFor('bkg_4')).toEqual({
      status: 'accepted',
      deliveredAt: null,
      acceptedAt: '2026-11-29T10:05:00.000Z',
      attempts: 1,
    })
  })
})
