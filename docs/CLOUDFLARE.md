# Cloudflare Free Tier — ecosystem reference

> **Status: research only (B8.0).** This document records what the official documentation said when checked on **2026-12-01**. It does not approve a deployment, provision any service, change application code, or add a dependency. The proposed architecture in [`DEPLOYMENT.md`](DEPLOYMENT.md) is awaiting maintainer approval; the existing D1–D7 decisions and all booking invariants remain in force.

## Purpose and scope

The goal of B8 is to learn and evaluate the Cloudflare ecosystem with this real application, using the **Free plan only**. This file is the shared vocabulary and source index for the four new B8 documents:

| Document | Question it answers |
| --- | --- |
| [`CLOUDFLARE.md`](CLOUDFLARE.md) (this file) | What Cloudflare offers on Free, what it costs, and what happens at the limits. |
| [`CLOUDFLARE-COMPATIBILITY.md`](CLOUDFLARE-COMPATIBILITY.md) | Can each existing component run on Workers unchanged, and what must be verified first? |
| [`DEPLOYMENT.md`](DEPLOYMENT.md) | Proposed same-origin architecture, configuration, secrets, local workflow, and rollback. |
| [`OPERATIONS.md`](OPERATIONS.md) | Free-tier quotas, monitoring, scheduled work, outbox drain, incidents, and demo vs production. |

The constraints for every B8 decision are: no Workers Paid, no Containers, no Render/Railway/VPS, no mandatory paid custom domain, and no change to PostgreSQL as the source of truth or to the atomic booking rules.

## How this was verified

- Official documentation only: `developers.cloudflare.com`, `cloudflare.com/plans`, `hono.dev`, `vite.dev`, `neon.tech/docs`, and `orm.drizzle.team/docs`. Where a fact lives in installed package source, the exact package version is stated.
- Every claim below was fetched on **2026-12-01**. Cloudflare changes limits and pricing; re-check the source index before acting on a number.
- Community posts, stale tutorials, and third-party articles are **not** evidence. Known source conflicts are recorded in [`CLOUDFLARE-COMPATIBILITY.md`](CLOUDFLARE-COMPATIBILITY.md#source-conflicts-and-stale-documentation) and [`OPERATIONS.md`](OPERATIONS.md#source-conflicts-and-unresolved-questions).

## Vocabulary used by the B8 documents

| Term | Meaning in this project |
| --- | --- |
| Worker | A JavaScript/TypeScript module running on `workerd`, Cloudflare's runtime. The Hono API would be exported from a Worker. |
| `workerd` | The runtime used both in production and by `wrangler dev` (through Miniflare). It is **not** Node.js 24, even though the local toolchain uses Node 24. [S6] |
| Wrangler | Cloudflare's CLI and configuration tool. `wrangler.jsonc` is the recommended config format for **Wrangler** projects. [S7] |
| `cf` | Cloudflare's newer CLI (beta) with a typed `cloudflare.config.ts`. For a project with **no** Cloudflare configuration — this repository — the official `cloudflare`/`cf-cli` skills require `cf` and forbid adding Wrangler. `cf` is not installed here. [S25] |
| Binding | A named resource injected into a Worker through `env` (for example an `ASSETS` binding or a `hyperdrive` binding). [S7] |
| Secret | An encrypted binding set with `wrangler secret put`; local values live in a git-ignored `.dev.vars`. Never put secrets in `vars` in `wrangler.jsonc`. [S8] |
| Environment | A named configuration (`env.<name>`) deployed with `--env`. Most keys are inheritable; bindings such as `vars` are **not** inherited and must be restated. [S7] |
| Static Assets | Files uploaded with a Worker version and served from the edge; a Vite `dist/` directory plus an `ASSETS` binding and SPA fallback. [S3] |
| Version / deployment | A version is a snapshot of code, assets, bindings and compatibility settings; a deployment routes traffic to versions. `wrangler deploy` does both at 100%. [S9] |
| Cron Trigger | A UTC schedule that calls the Worker's `scheduled()` handler directly; no public HTTP route is required. [S10] |
| Queues | A message queue with retries and a dead-letter queue. Available on Free since 2026-02-04, but with 24-hour retention. [S11] [S12] |
| Hyperdrive | Edge-side pooling and read caching for a regional Postgres/MySQL database through TCP drivers. Included on Free. [S13] [S14] |
| Workers Logs / Observability | Invocation logs, custom logs, errors and exceptions queryable in the dashboard. On by default for new Workers. [S15] |
| `*.workers.dev` | The free subdomain provided to every account. It requires no custom domain, but Cloudflare explicitly calls it a "Free website" intended for personal or hobby projects, not business-critical production. [S16] |

## What exists on the Free plan

These are account-level numbers verified on 2026-12-01. They are limits, not targets; a demo should stay far below them.

| Resource | Workers Free | Workers Paid | Source |
| --- | --- | --- | --- |
| Requests | 100,000/day, reset 00:00 UTC | No limit (10M/month included, then $0.30/M) | [S1] [S2] |
| CPU time | 10 ms per HTTP request and per Cron invocation | 5 min max, default 30 s (opt-in via `cpu_ms`); 15 min for Cron intervals ≥ 1 h | [S1] [S2] [S4] |
| Memory | 128 MB per isolate (not per invocation) | 128 MB | [S1] |
| Subrequests | 50 per invocation (+1,000 to internal services) | 10,000 per invocation | [S1] |
| Simultaneous connections waiting for headers | 6 per invocation | 6 per invocation | [S1] |
| Bundle size (uncompressed) | 64 MiB | 64 MiB | [S1] |
| Global-scope startup | 1 second | 1 second | [S1] |
| Workers per account | 100 | 500 | [S1] |
| Cron Triggers per account | 5 | 1,000 | [S1] |
| Static asset files per version | 20,000 (25 MiB max each) | 100,000 (25 MiB max each) | [S1] |
| Versions retained | 30 days, up to 100 most recent | same | [S9] |
| Hyperdrive queries | 100,000/day, reset 00:00 UTC | Unlimited | [S13] |
| Hyperdrive configurations | 10 per account, ~20 origin connections each | higher; see source | [S14] |
| Queues operations | 10,000/day across all queues; 24 h retention (not configurable) | 1M/month included, then $0.40/M; retention up to 14 days | [S12] [S17] |
| Workers Logs ingestion (from 2026-12-01) | 0.5 GB/day, 7-day retention, **extra ingestion not available** | higher allowances; see source | [S18] |
| Logpush | Not available | Paid only | [S19] |
| Custom domain | Not required for `*.workers.dev` | Not required | [S16] |

Paid has a **$5/month minimum** and is a separate subscription from a Free/Pro/Business website plan. No payment method is needed to start on Free; one is required only to purchase paid products. [S2] [S20]

## What happens at the limits

- **Daily request cap exceeded:** Cloudflare returns **Error 1027**. The route can be configured as *fail open* (bypasses the Worker and serves the origin) or *fail closed* (a Cloudflare 1027 page). With a `workers.dev`-only deployment and no origin, fail-closed means the site is unavailable until the 00:00 UTC reset. There is **no automatic upgrade** to Paid. [S1] [S21]
- **CPU or memory exceeded:** **Error 1102** (`Worker exceeded resource limits`). Dashboard shows `Exceeded CPU Time Limits` / `Exceeded Memory`; the invocation outcome is `exceededCpu` / `exceededMemory`. The runtime tolerates occasional overruns but terminates consistent ones. [S1]
- **Startup exceeded:** error 10021, `Script startup exceeded CPU time limit`. [S1]
- **Hyperdrive quota exceeded:** further operations of that type fail with an error until the daily reset. [S13]
- **Queues quota exceeded:** error 10253 (`FreeTierLimitExceeded`). [S17]
- **Logs ingestion exceeded on Free:** ingestion stops until 00:00 UTC; already-ingested data remains queryable for seven days. [S18]
- **Alerts:** published alert mechanisms cover billing/spend, not an approaching free-quota threshold. Any threshold warning must be built from Workers Logs or an external check. [S22]

## Service map for this system

| Concern | Today (local / planned D8) | Proposed Cloudflare Free mapping | Change to application code in B8.0? |
| --- | --- | --- | --- |
| React + Vite SPA | `apps/web`, Vite `dist/` | Static Assets with SPA fallback [S3] | No |
| Hono API | `apps/api`, Node server on port 3000 | Worker exporting `app` / `{ fetch, scheduled }` [S5] | No (research phase); a Worker entry is a B8.2 proposal |
| Same origin | Vite `/api` proxy in dev | `run_worker_first: ["/api/*"]` + assets for everything else [S3] [S6] | No |
| Postgres | Neon pooled + unpooled strings | Neon HTTP from the Worker; Hyperdrive evaluated separately [S23] [S14] | No |
| Atomic writes | `db.batch()` → one non-interactive Postgres transaction [S24] | unchanged; transport does not change the invariant | No |
| Staff auth | Better Auth, Drizzle adapter, cookies | Worker-compatible in principle; CPU budget is the open risk (see compatibility doc) | No |
| Mail outbox | Postgres `mail_messages`, `npm run mail:drain` | keep the outbox; evaluate a Cron-triggered drain before Queues [S10] [S11] | No |
| Email provider | Resend with idempotency keys and webhook | external HTTPS from the Worker; no Cloudflare email service | No |
| Secrets | `.env` on the API side | Wrangler secrets / `.dev.vars` [S8] | No |
| Observability | local logs and durable evidence under `.booking-work/` | Workers Logs on Free, 7-day retention [S15] [S18] | No |
| Rollback | forward-only migrations, code revert | Worker versions + rollback; data is **not** rolled back [S9] | No |

## Official source index

All sources were accessed on **2026-12-01**. Re-verify before relying on a quota or price.

- **[S1]** Workers limits — <https://developers.cloudflare.com/workers/platform/limits/>
- **[S2]** Workers pricing — <https://developers.cloudflare.com/workers/platform/pricing/>
- **[S3]** Workers Static Assets — <https://developers.cloudflare.com/workers/static-assets/>
- **[S4]** Higher CPU limits changelog (2025-03-25, Paid opt-in) — <https://developers.cloudflare.com/changelog/post/2025-03-25-higher-cpu-limits>
- **[S5]** Hono on Cloudflare Workers — <https://hono.dev/docs/getting-started/cloudflare-workers>
- **[S6]** Static Assets SPA routing — <https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/>
- **[S7]** Wrangler configuration — <https://developers.cloudflare.com/workers/wrangler/configuration/>
- **[S8]** Secrets — <https://developers.cloudflare.com/workers/configuration/secrets/>
- **[S9]** Versions and deployments — <https://developers.cloudflare.com/workers/versions-and-deployments/>
- **[S10]** Cron Triggers — <https://developers.cloudflare.com/workers/configuration/cron-triggers/>
- **[S11]** Queues overview — <https://developers.cloudflare.com/queues/>
- **[S12]** Queues pricing — <https://developers.cloudflare.com/queues/platform/pricing/>
- **[S13]** Hyperdrive pricing — <https://developers.cloudflare.com/hyperdrive/platform/pricing/>
- **[S14]** Hyperdrive limits — <https://developers.cloudflare.com/hyperdrive/platform/limits>
- **[S15]** Workers Logs — <https://developers.cloudflare.com/workers/observability/logs/workers-logs/>
- **[S16]** `workers.dev` — <https://developers.cloudflare.com/workers/configuration/routing/workers-dev/>
- **[S17]** Queues limits — <https://developers.cloudflare.com/queues/platform/limits/>
- **[S18]** Cloudflare Observability pricing — <https://developers.cloudflare.com/observability/pricing/>
- **[S19]** Workers Logpush — <https://developers.cloudflare.com/workers/observability/logs/logpush/>
- **[S20]** Create a billing profile — <https://developers.cloudflare.com/billing/get-started/create-billing-profile/>
- **[S21]** Errors and exceptions (1027, 1102, 1103) — <https://developers.cloudflare.com/workers/observability/errors>
- **[S22]** Spending limits and alerts — <https://developers.cloudflare.com/billing/manage/spend-management/>
- **[S23]** Neon: Use Neon with Cloudflare Workers — <https://neon.tech/docs/guides/cloudflare-workers>
- **[S24]** Drizzle + Neon — <https://orm.drizzle.team/docs/connect-neon>
- **[S25]** `cf` programmatic configuration — <https://developers.cloudflare.com/cf/projects/cloudflare-config/> · <https://developers.cloudflare.com/cf/get-started/>

Detailed, topic-by-topic sources (including Node compatibility, scheduled handlers, service bindings, waitUntil, and the installed Drizzle source) are listed in [`CLOUDFLARE-COMPATIBILITY.md`](CLOUDFLARE-COMPATIBILITY.md#official-sources) and [`OPERATIONS.md`](OPERATIONS.md#official-sources).

## Unresolved questions carried into later phases

1. Whether gradual/percentage deployments are available on Free — no plan restriction is documented, but absence of a restriction is not proof. Verify in the dashboard before designing a release around it. [S9]
2. Whether `run_worker_first: ["/api/*"]` behaves as documented in this monorepo's real Vite build; the glob grammar and path resolution need a real deployment. [S3] [S7]
3. Exact Cron Trigger retry and overlap semantics on failure; current official pages do not state them. All scheduled work must be idempotent. [S10]
4. Whether Cron invocations draw from the same 100,000/day request allowance as HTTP invocations. [S1] [S10]
5. Whether any account-specific grandfathering applies to the Observability pricing change effective 2026-12-01. [S18]
6. Node 24 local parity with `workerd` is not promised; verify in `cf dev` (or `wrangler dev` in a Wrangler project) and in a deployed Worker. [S6] [S25]
