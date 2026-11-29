import 'dotenv/config'
import { serve } from '@hono/node-server'
import { app } from './app.js'
import { drainMailQueue } from './features/mail/index.js'

serve(
  {
    fetch: app.fetch,
    port: Number(process.env.PORT) || 3000,
  },
  (info) => {
    console.log(`Server is running on http://localhost:${info.port}`)
  },
)

// D6: one always-on Node service (D8) owns retries. Explicit opt-in keeps
// development and CI on the local adapter and avoids accidental sends.
if (process.env.MAIL_DRIVER === 'resend') {
  const retryTimer = setInterval(() => {
    void drainMailQueue()
  }, 60_000)
  retryTimer.unref()
}
