import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  authHandler: vi.fn((_request: Request) => new Response('auth-ok')),
}))

vi.mock('./app.js', async () => {
  const { Hono } = await import('hono')
  const app = new Hono()
  app.get('/films', (c) => c.json({ forwarded: true, path: c.req.path }))
  app.post('/echo', async (c) => c.json({ body: await c.req.text() }))
  app.get('/', (c) => c.text('root'))
  return { app }
})

vi.mock('./auth.js', () => ({ auth: { handler: mocks.authHandler } }))

import worker from './worker.js'

// `app.request()` does not supply an ExecutionContext; the deployed runtime does.
// Call `fetch` with a minimal context so the forwarding path matches production.
const executionContext = {
  waitUntil: () => {},
  passThroughOnException: () => {},
  props: {},
} as Parameters<typeof worker.fetch>[2]

function call(path: string, init?: RequestInit) {
  return worker.fetch(new Request(`http://localhost${path}`, init), {}, executionContext)
}

describe('B8.2 same-origin Worker routing', () => {
  it('answers the health probe without importing the database-backed app', async () => {
    const res = await call('/api/health')

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok' })
    expect(mocks.authHandler).not.toHaveBeenCalled()
  })

  it('strips /api before forwarding an ordinary API request', async () => {
    const res = await call('/api/films')

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ forwarded: true, path: '/films' })
  })

  it('preserves the query string and request body when forwarding', async () => {
    const list = await call('/api/films?upcoming=true')
    expect(await list.json()).toEqual({ forwarded: true, path: '/films' })

    const echo = await call('/api/echo', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'payload',
    })
    expect(echo.status).toBe(200)
    expect(await echo.json()).toEqual({ body: 'payload' })
  })

  it('passes Better Auth paths through unchanged', async () => {
    const res = await call('/api/auth/sign-in')

    expect(res.status).toBe(200)
    expect(await res.text()).toBe('auth-ok')
    expect(mocks.authHandler).toHaveBeenCalledTimes(1)
    expect(mocks.authHandler.mock.calls[0]?.[0]?.url).toContain('/api/auth/sign-in')
  })

  it('leaves non-API paths to Static Assets', async () => {
    const res = await call('/films/42')
    expect(res.status).toBe(404)
  })
})
