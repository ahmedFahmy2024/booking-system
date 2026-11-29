import { zValidator } from '@hono/zod-validator'
import { and, desc, eq, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../../auth/middleware.js'
import { requireStaff } from '../../auth/middleware.js'
import { getDb } from '../../db/index.js'
import {
  STAFF_ACTIVITY_ACTIONS,
  STAFF_ACTIVITY_OUTCOMES,
  STAFF_ACTIVITY_TARGET_TYPES,
  staffActivity,
  type StaffActivityAction,
  type StaffActivityOutcome,
  type StaffActivityTargetType,
} from '../../db/schema.js'

/**
 * B6.3 / D7: a durable audit trail for significant staff actions. Recording is
 * server-side only — there is deliberately no write route. `recordStaffActivity`
 * is called after a successful booking, showtime or staff-access change, and a
 * stable event key makes replaying an already recorded outcome a no-op.
 *
 * The read route is staff-only and returns a fixed projection: no guest
 * credential, verifier, ciphertext or contact detail is ever stored here or
 * returned. Denial happens in `requireStaff` before any database work.
 */
export const staffActivityRoutes = new Hono<AuthEnv>()

export interface ActivityActor {
  id: string
  name?: string | null
}

export interface RecordActivityInput {
  action: StaffActivityAction
  outcome: StaffActivityOutcome
  actor: ActivityActor
  targetType: StaffActivityTargetType
  targetId: string
  reason?: string | null
  /** Callers with a stored outcome instant pass it so a replay derives the same key. */
  occurredAt?: Date
  /** Override only when more than one event can target the same record at one instant. */
  eventKey?: string
}

/** Idempotently append one significant action to the audit trail. */
export async function recordStaffActivity(input: RecordActivityInput): Promise<void> {
  const occurredAt = input.occurredAt ?? new Date()
  const eventKey =
    input.eventKey ?? `${input.action}:${input.targetId}:${occurredAt.toISOString()}`

  const values = {
    eventKey,
    action: input.action,
    outcome: input.outcome,
    actorUserId: input.actor.id,
    actorName: input.actor.name ?? null,
    targetType: input.targetType,
    targetId: input.targetId,
    reason: input.reason ?? null,
    occurredAt,
  }

  // One bounded retry for a transient Neon error. The stable event key makes
  // the second attempt safe even if the first insert actually committed.
  for (let attempt = 0; ; attempt++) {
    try {
      await getDb()
        .insert(staffActivity)
        .values(values)
        .onConflictDoNothing({ target: staffActivity.eventKey })
      return
    } catch (error) {
      if (attempt >= 1) throw error
    }
  }
}

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  action: z.enum(STAFF_ACTIVITY_ACTIONS).optional(),
  outcome: z.enum(STAFF_ACTIVITY_OUTCOMES).optional(),
  targetType: z.enum(STAFF_ACTIVITY_TARGET_TYPES).optional(),
  actorUserId: z.union([z.literal(''), z.uuid()]).default(''),
})

export type StaffActivityQuery = z.infer<typeof listQuerySchema>

function activityConditions(query: StaffActivityQuery) {
  const conditions = []
  if (query.action) conditions.push(eq(staffActivity.action, query.action))
  if (query.outcome) conditions.push(eq(staffActivity.outcome, query.outcome))
  if (query.targetType) conditions.push(eq(staffActivity.targetType, query.targetType))
  if (query.actorUserId) conditions.push(eq(staffActivity.actorUserId, query.actorUserId))
  return conditions.length ? and(...conditions) : undefined
}

function activityRow(row: typeof staffActivity.$inferSelect) {
  return {
    id: row.id,
    action: row.action,
    outcome: row.outcome,
    actorUserId: row.actorUserId,
    actorName: row.actorName,
    targetType: row.targetType,
    targetId: row.targetId,
    reason: row.reason,
    occurredAt: row.occurredAt.toISOString(),
  }
}

staffActivityRoutes.get('/', requireStaff, zValidator('query', listQuerySchema), async (c) => {
  const query = c.req.valid('query')
  const where = activityConditions(query)
  const db = getDb()

  const countQuery = db
    .select({ count: sql<number>`count(*)::int` })
    .from(staffActivity)
  const counted = await (where ? countQuery.where(where) : countQuery)
  const total = counted[0]?.count ?? 0

  const rows = await db
    .select()
    .from(staffActivity)
    .where(where ?? sql`true`)
    .orderBy(desc(staffActivity.occurredAt), desc(staffActivity.id))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)

  return c.json({
    items: rows.map(activityRow),
    total,
    page: query.page,
    pageSize: query.pageSize,
    pageCount: Math.max(1, Math.ceil(total / query.pageSize)),
  })
})
