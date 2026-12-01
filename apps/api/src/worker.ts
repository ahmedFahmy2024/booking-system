import { Hono } from 'hono'

/**
 * B8.2: same-origin Worker entry. Static Assets own every non-API path; only
 * `/api/*` and `/webhooks/*` reach this Worker (see cloudflare.config.ts).
 *
 * The monorepo's Hono app registers its routes at `/staff`, `/bookings`, etc.
 * and Better Auth owns `/api/auth` itself. The Vite dev proxy therefore strips
 * `/api` from ordinary API calls but leaves `/api/auth` untouched. Reproduce
 * that split here so the deployed origin behaves like local development.
 *
 * The real app is imported lazily: a health probe must not require a database
 * connection string, and module-scope auth setup stays out of the G1 path.
 */
const worker = new Hono()

worker.get('/api/health', (c) => c.json({ status: 'ok' }))

worker.all('/api/auth/*', async (c) => {
  const { auth } = await import('./auth.js')
  return auth.handler(c.req.raw)
})

worker.all('/api/*', async (c) => {
  const { app } = await import('./app.js')
  const url = new URL(c.req.url)
  url.pathname = url.pathname.slice('/api'.length) || '/'

  const init: RequestInit = { method: c.req.method, headers: c.req.raw.headers }
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    init.body = await c.req.arrayBuffer()
  }

  return app.fetch(new Request(url, init), c.env, c.executionCtx)
})

worker.all('/webhooks/*', async (c) => {
  const { app } = await import('./app.js')
  return app.fetch(c.req.raw, c.env, c.executionCtx)
})

export default worker
