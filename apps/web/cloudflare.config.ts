import { defineConfig } from 'cf/config'

/**
 * B8.2 (cf-only; no Wrangler config). Vite's client build provides the Static
 * Asset source; this file only controls Worker/runtime routing.
 *
 * `/api/*` and `/webhooks/*` run the Hono Worker first so neither an API
 * navigation nor a provider callback can be answered with the SPA shell.
 * Secrets and the Cron trigger are intentionally added in later B8 phases,
 * when those paths are actually exercised.
 */
export default defineConfig({
  worker: {
    name: 'cinema-booking',
    compatibilityDate: '2026-12-01',
    entrypoint: '../api/src/worker.ts',
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api/*', '/webhooks/*'],
    },
    workersDev: true,
    observability: {
      enabled: true,
      headSamplingRate: 1,
      traces: { enabled: true },
    },
  },
})
