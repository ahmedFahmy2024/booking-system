import { Resend } from 'resend'
import type { MailAdapter, MailMessage, MailSendResult } from './index.js'

/**
 * D6 production adapter. The installed SDK returns `{ data, error }` instead of
 * throwing for API failures, so `error` is checked explicitly. Retries reuse
 * the row's stable delivery key as the Resend idempotency key (24h window),
 * which prevents a lost response from producing a second email.
 */
type ResendErrorLike = { name?: string; message?: string; statusCode?: number | null }

export interface ResendClientLike {
  emails: {
    send(
      payload: { from: string; to: string[]; subject: string; text: string; html: string },
      options: { idempotencyKey: string },
    ): Promise<{ data: { id: string } | null; error: ResendErrorLike | null }>
  }
}

const RETRYABLE_NAMES = new Set([
  'rate_limit_exceeded',
  'internal_server_error',
  'application_error',
])

function isRetryable(error: ResendErrorLike): boolean {
  if (error.name && RETRYABLE_NAMES.has(error.name)) return true
  return error.statusCode === 429 || (error.statusCode != null && error.statusCode >= 500)
}

/** Never persist or log a recipient, link or credential inside a provider error. */
export function sanitizeProviderError(error: ResendErrorLike): MailSendResult['error'] {
  const name = error.name ?? 'resend_error'
  const message = error.message ?? ''
  const unsafe = message.includes('@') || /https?:\/\//.test(message) || message.includes('gl_')
  return {
    name,
    message: unsafe || message.length === 0 ? name : message.slice(0, 200),
    retryable: isRetryable(error),
  }
}

let cachedClient: ResendClientLike | undefined

function defaultClient(): ResendClientLike | null {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) return null
  if (!cachedClient) cachedClient = new Resend(apiKey) as unknown as ResendClientLike
  return cachedClient
}

export function createResendAdapter(client: ResendClientLike | null = defaultClient()): MailAdapter {
  return {
    async send(message: MailMessage): Promise<MailSendResult> {
      const from = process.env.MAIL_FROM
      if (!client || !from) {
        return {
          accepted: false,
          error: {
            name: 'mail_configuration_error',
            message: 'RESEND_API_KEY and MAIL_FROM are required for the Resend adapter',
            retryable: false,
          },
        }
      }

      const { data, error } = await client.emails.send(
        {
          from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          html: message.html ?? `<p>${message.text}</p>`,
        },
        { idempotencyKey: message.deliveryKey ?? `${message.kind}/${message.to}` },
      )

      if (error) return { accepted: false, error: sanitizeProviderError(error) }
      return { accepted: true, providerMessageId: data?.id }
    },
  }
}

export const resendMailAdapter: MailAdapter = {
  send: (message) => createResendAdapter().send(message),
}
