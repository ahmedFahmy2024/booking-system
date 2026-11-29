import { and, eq, isNull } from 'drizzle-orm'
import { Hono } from 'hono'
import { Resend } from 'resend'
import { z } from 'zod'
import { getDb } from '../../db/index.js'
import { mailMessages } from '../../db/mail-schema.js'

/**
 * D6/B7.3: provider acceptance and delivery are different facts. Only a
 * signature-verified `email.delivered` event may stamp `delivered_at`; every
 * other event is acknowledged without a database write. The signed body is
 * read as raw text because the signature covers the exact bytes.
 */
export const mailWebhookRoutes = new Hono()

const deliveredEventSchema = z.object({
  type: z.literal('email.delivered'),
  created_at: z.iso.datetime(),
  data: z.object({ email_id: z.string().min(1) }),
})

function verifySignature(payload: string, headers: { id: string; timestamp: string; signature: string }): unknown {
  // The API key is irrelevant to `webhooks.verify`; it only gates email sends.
  // A placeholder keeps signature verification usable in local rehearsals.
  const client = new Resend(process.env.RESEND_API_KEY ?? 'webhook-verification-only')
  return client.webhooks.verify({
    payload,
    headers: { id: headers.id, timestamp: headers.timestamp, signature: headers.signature },
    webhookSecret: process.env.RESEND_WEBHOOK_SECRET!,
  })
}

/** Idempotent: a repeated delivery event cannot change the stored instant. */
export async function stampDelivery(providerMessageId: string, deliveredAt: Date): Promise<void> {
  if (!process.env.DATABASE_URL) return
  await getDb()
    .update(mailMessages)
    .set({ deliveredAt, updatedAt: new Date() })
    .where(
      and(
        eq(mailMessages.providerMessageId, providerMessageId),
        isNull(mailMessages.deliveredAt),
      ),
    )
}

mailWebhookRoutes.post('/resend', async (c) => {
  const secret = process.env.RESEND_WEBHOOK_SECRET
  if (!secret) return c.json({ error: 'webhook_not_configured' }, 503)

  const id = c.req.header('svix-id')
  const timestamp = c.req.header('svix-timestamp')
  const signature = c.req.header('svix-signature')
  if (!id || !timestamp || !signature) return c.json({ error: 'webhook_invalid' }, 400)

  const payload = await c.req.text()
  let event: unknown
  try {
    event = verifySignature(payload, { id, timestamp, signature })
  } catch {
    // Never log the body: it may carry a recipient, link or credential.
    return c.json({ error: 'webhook_invalid' }, 400)
  }

  const parsed = deliveredEventSchema.safeParse(event)
  if (!parsed.success) return c.json({ received: true })

  await stampDelivery(parsed.data.data.email_id, new Date(parsed.data.created_at))
  return c.json({ received: true })
})
