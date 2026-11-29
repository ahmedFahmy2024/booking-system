import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createResendAdapter, sanitizeProviderError, type ResendClientLike } from './resend.js'

function clientReturning(result: {
  data?: { id: string } | null
  error?: { name: string; message: string; statusCode: number | null } | null
}) {
  const send = vi.fn(async () => ({
    data: result.data ?? null,
    error: result.error ?? null,
    headers: null,
  }))
  const client = { emails: { send } } as unknown as ResendClientLike
  return { client, send }
}

const originalDriver = process.env.MAIL_DRIVER
const originalKey = process.env.RESEND_API_KEY
const originalFrom = process.env.MAIL_FROM

beforeEach(() => {
  process.env.RESEND_API_KEY = 're_test_key'
  process.env.MAIL_FROM = 'Cinema <mail@example.com>'
})

afterEach(() => {
  if (originalDriver === undefined) delete process.env.MAIL_DRIVER
  else process.env.MAIL_DRIVER = originalDriver
  if (originalKey === undefined) delete process.env.RESEND_API_KEY
  else process.env.RESEND_API_KEY = originalKey
  if (originalFrom === undefined) delete process.env.MAIL_FROM
  else process.env.MAIL_FROM = originalFrom
})

describe('Resend adapter', () => {
  it('sends html and text once with the stable delivery key as idempotency key', async () => {
    const { client, send } = clientReturning({ data: { id: 'msg_123' } })
    const result = await createResendAdapter(client).send({
      to: 'guest@example.com',
      subject: 'تأكيد حجزك',
      text: 'نص الرسالة',
      html: '<p>نص الرسالة</p>',
      kind: 'guest-link',
      deliveryKey: 'guest-link/bkg_1',
    })

    expect(result).toEqual({ accepted: true, providerMessageId: 'msg_123' })
    expect(send).toHaveBeenCalledTimes(1)
    const [payload, options] = send.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { idempotencyKey: string },
    ]
    expect(payload).toMatchObject({
      from: 'Cinema <mail@example.com>',
      to: ['guest@example.com'],
      subject: 'تأكيد حجزك',
      text: 'نص الرسالة',
      html: '<p>نص الرسالة</p>',
    })
    expect(options.idempotencyKey).toBe('guest-link/bkg_1')
  })

  it('reports validation errors as terminal and rate limits as retryable', async () => {
    const validation = clientReturning({
      error: { name: 'validation_error', message: 'invalid from', statusCode: 400 },
    })
    await expect(
      createResendAdapter(validation.client).send({
        to: 'a@example.com',
        subject: 's',
        text: 't',
        kind: 'guest-link',
      }),
    ).resolves.toMatchObject({ accepted: false, error: { name: 'validation_error', retryable: false } })

    const limited = clientReturning({
      error: { name: 'rate_limit_exceeded', message: 'slow down', statusCode: 429 },
    })
    await expect(
      createResendAdapter(limited.client).send({
        to: 'a@example.com',
        subject: 's',
        text: 't',
        kind: 'guest-link',
      }),
    ).resolves.toMatchObject({ accepted: false, error: { retryable: true } })
  })

  it('fails closed without provider configuration and never stores a recipient in an error', async () => {
    delete process.env.MAIL_FROM
    const { client } = clientReturning({ data: { id: 'x' } })
    await expect(
      createResendAdapter(client).send({
        to: 'guest@example.com',
        subject: 's',
        text: 't',
        kind: 'password-reset',
      }),
    ).resolves.toMatchObject({ accepted: false, error: { name: 'mail_configuration_error' } })

    const sanitized = sanitizeProviderError({
      name: 'validation_error',
      message: 'bad recipient guest@example.com at https://example.com/?token=gl_secret',
      statusCode: 400,
    })
    expect(sanitized).toEqual({ name: 'validation_error', message: 'validation_error', retryable: false })
  })
})
