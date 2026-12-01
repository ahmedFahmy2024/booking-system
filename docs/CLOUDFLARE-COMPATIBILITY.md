# Cloudflare compatibility assessment

> **Status: research only (B8.0).** Verified against official sources on **2026-12-01**. "Compatible" below means the official documentation supports running the component on Workers; it does **not** mean this application has been deployed or verified there. No gate in this document has been run. See [`CLOUDFLARE.md`](CLOUDFLARE.md) for the shared source index and [`DEPLOYMENT.md`](DEPLOYMENT.md) for the unapproved architecture proposal.

## 1. Verdict legend

| Verdict | Meaning |
| --- | --- |
| **Documented** | Both vendors document the component on Workers; no known blocker. Still needs a real deployment check. |
| **Verify first** | Documented as possible, but a platform limit or local-vs-deployed difference can break it. A named gate must pass. |
| **Risk** | A documented constraint can break the existing behavior; no safe workaround is proven on Free. |
| **Separate decision** | A valid alternative that changes the current driver or architecture; not part of the first deployment. |

## 2. Component matrix

| Component (installed version) | Workers verdict | Why | Gate |
| --- | --- | --- | --- |
| React 19.3.1 + Vite 8.3.6 build output | **Documented** | Vite's `dist/` is served by Workers Static Assets with `not_found_handling: "single-page-application"`. [C6] [C7] | G1 |
| Hono 4.13.16 | **Documented** | Web-standards framework; `export default app` or `{ fetch, scheduled }`, bindings via `c.env`. No adapter required. [C11] | G1 |
| Same-origin `/api/*` + SPA | **Verify first** | Default is assets-first; `run_worker_first: ["/api/*"]` is required, and the array form avoids the `Sec-Fetch-Mode: navigate` heuristic that would serve `index.html` for API navigations. [C6] [C7] [C9] | G1 |
| `@neondatabase/serverless` 1.2.1, HTTP mode | **Documented** | `neon()` uses `fetch`, needs no WebSockets and no `nodejs_compat` for that path; Neon documents the serverless-driver path for Workers with the pooled string. [C13] [C14] | G2 |
| `drizzle-orm` 0.45.4, `neon-http` adapter | **Documented** | `db.batch()` calls Neon's non-interactive `client.transaction(...)`; `db.transaction()` throws `No transactions support in neon-http driver`. [C16] [C17] | G2 |
| Postgres constraints, exclusion constraint, `FOR SHARE` trigger, idempotency uniqueness | **Documented** | Enforced in Postgres; transport-independent. No app-level holds are introduced. Hyperdrive would add transaction-pooling and stale-cache concerns. [C16] [C19] [C22] | G2 |
| Hyperdrive | **Separate decision** | Included on Free (100k queries/day), but it is TCP-based and Neon recommends native `pg`/`postgres.js` with a **direct** string and pooling off — i.e. a driver migration. Not usable with `neon-http` by official guidance. [C13] [C18] [C20] | G2 (measurement only) |
| Better Auth 1.7.27, Drizzle adapter | **Verify first** | Official Cloudflare guide exists; requires Node APIs (`node:crypto`, `AsyncLocalStorage`), `nodejs_compat` (default at compatibility date ≥ 2026-08-04), an HTTP-based DB driver, `cf-connecting-ip`, and `waitUntil` for background tasks. [C23] [C24] | G3, G4 |
| Better Auth password hashing | **Risk** | Free CPU is 10 ms/request; Cloudflare says auth work typically takes 10–20 ms. 1.7.27 selects native `node:crypto` scrypt under the `node` export condition, which addressed a known pure-JS scrypt CPU failure (issue #8860), but native scrypt CPU on Workers is not quantified officially. [C1] [C27] [C28] [C29] | G3 |
| Better Auth cookies and sessions | **Verify first** | `HttpOnly`, `Secure` on HTTPS, `SameSite=Lax`, `__Secure-` prefix (not `__Host-`), HMAC-signed with `BETTER_AUTH_SECRET`; sessions in Postgres via Drizzle. `baseURL` must be set explicitly to the Workers origin. [C25] [C26] [C27] | G4 |
| `resend` 6.41.0 SDK | **Documented** | Both Cloudflare and Resend publish Workers examples; SDK uses global `fetch`. It returns `{ data, error }` but can also throw, so both paths need handling. [C30] [C31] [C32] | G5 |
| Resend idempotency and webhook | **Verify first** | `delivery_key` maps to `Idempotency-Key`, retained 24 h. `webhooks.verify()` uses `standardwebhooks` over the raw body; Worker compatibility is likely but not officially certified. [C32] [C33] [C37] | G5 |
| Resend sender domain | **Known limitation** | Without a verified custom domain, `onboarding@resend.dev` only mails the account owner; arbitrary recipients get 403. No paid Cloudflare domain is needed, but a verified Resend domain (DNS you own) is required for real recipients. [C35] [C36] | G5 |
| Cron Triggers (mail drain) | **Verify first** | 5/account on Free, UTC, 10 ms CPU, 15 min wall time, `scheduled()` needs no public route. Retry and overlap semantics are **not documented** — the drain must be idempotent. [C38] [C39] [C1] | G6 |
| Cloudflare Queues | **Separate decision** | On Free since 2026-02-04: 10k operations/day, 24 h non-configurable retention. Useful for retries/DLQ but cannot replace the durable Postgres outbox. [C40] [C41] [C42] | G6 (evaluation only) |
| Workers Logs / Observability | **Documented** | On by default; from 2026-12-01 Free has 0.5 GB/day ingestion and 7-day retention, no extra ingestion. Logpush is Paid-only. [C45] [C46] | G7 |
| Versions and rollback | **Verify first** | `wrangler deploy` deploys at 100%; versions are immutable candidates for 30 days/100 versions; rollback is a new 100% deployment and does **not** roll back data or bindings. [C47] | G7 |
| `wrangler dev` vs Node 24 | **Verify first** | Local Worker execution uses Miniflare/`workerd`, not Node 24; local Node parity cannot be assumed. [C48] | all gates |

## 3. Runtime and Node compatibility

- Free: 10 ms CPU per HTTP request and per Cron invocation; 128 MB per isolate; 50 subrequests; 6 simultaneous connections waiting for headers; 64 MiB uncompressed bundle; 1 second global-scope startup. Network waiting does not consume CPU. [C1]
- Exceeding CPU/memory yields Error 1102 (`exceededCpu` / `exceededMemory`); startup overrun yields 10021. [C1]
- Compatibility dates **≥ 2026-08-04** enable `nodejs_compat` and `nodejs_compat_v2` by default — omit the flags in new configs. Dates 2024-09-23–2026-08-03 need `nodejs_compat`. [C2]
- `node:crypto` is supported (except `argon2*` and `randomUUIDv7`); Web Crypto works without a flag. `node:fs` is an in-memory VFS with a non-persistent `/tmp` per request; `node:net` supports outbound TCP but **not** `net.Server`; many modules are import-only stubs or throwing polyfills. [C2] [C3] [C4] [C5]
- Native Node addons are not documented as supported; treat them as unsupported. Node 24 local parity with `workerd` is not promised — native implementations merely target the "Current release of Node.js". [C2] [C48]

**Consequence for this app:** keep the local Node/Vite/Hono workflow for development, but validate anything runtime-sensitive in `cf dev` (or `wrangler dev`, if a maintainer later chooses a Wrangler project) and in a deployed Worker. Do not rely on `fs`, long-lived sockets, or module-scope pools. This repository has no Cloudflare configuration, so the installed official skills require `cf` and forbid adding Wrangler. [C49] [C50]

## 4. Static assets and same-origin routing

The proposed routing is a single Worker version containing both the Vite `dist/` assets and the Hono API:

- `assets.directory` points at the built web output; `assets.binding = "ASSETS"`; `not_found_handling: "single-page-application"` returns `index.html` for unmatched non-API paths. [C6] [C7]
- `run_worker_first: ["/api/*"]` makes API paths invoke Hono before asset lookup. The array form is required to disable the `Sec-Fetch-Mode: navigate` heuristic that would otherwise serve HTML for a browser navigation to `/api/...`. Advanced routing requires Wrangler ≥ 4.20.0 and Cloudflare Vite plugin ≥ 1.7.0. [C7] [C9]
- Asset requests and storage are free and unlimited, but requests matching `run_worker_first` consume Worker invocations and receive **429 after the free request cap**. Keep hashed assets out of `/api/*`. [C8]
- Asset requests are cached per version manifest; an open tab from an older version may request a hashed bundle absent from the new version. Rollback must consider asset retention. [C6] [C47]

**CLI-specific field names:** the platform behavior above is the same for both CLIs, but this project has no Cloudflare configuration, so the installed `cloudflare` and `cf-cli` skills require `cf`, not Wrangler. In a `cf` project the static asset **source** is the Vite build output — `cloudflare.config.ts` has no `assets.directory` — the routing field is `runWorkerFirst` (not `run_worker_first`), and the Cron trigger is `triggers.scheduled({ schedule })` (not `triggers.crons`). Do not copy Wrangler field names into `cloudflare.config.ts`. [C49] [C50]

This is a **proposed configuration**; no Cloudflare configuration file exists in the repository yet. Note also that the current web app uses `VITE_API_URL=/api` in production, which already matches the same-origin shape. [project file: `apps/web/.env.example`]

## 5. Database path

- **Keep the current path first.** `neon()` HTTP + `drizzle-orm/neon-http` uses `fetch`, supports non-interactive transactions, and needs no WebSocket lifecycle. Use the pooled Neon string and `wrangler secret put DATABASE_URL` / `.dev.vars`. [C13] [C14] [C10]
- `db.batch()` is the atomicity mechanism: in the pinned 0.45.4 source it builds all statements and calls `client.transaction(builtQueries, queryConfig)` — one server-side non-interactive transaction. A later statement cannot read an earlier one's result; values must be computable up front. Interactive `db.transaction()` is unavailable in this adapter. [C17]
- `neon-serverless` (WebSocket) offers interactive transactions but requires create/use/close inside a single request on Workers; it is not needed for the current invariants. [C14]
- **Hyperdrive is a separate evaluation, not a prerequisite.** It is TCP pooling + read caching for native drivers. Neon says to use `pg`/`postgres.js` with a direct string and pooling off; combining it with `neon-http` is not documented. If evaluated later: use a cache-disabled binding for freshness-sensitive reads (sessions, permissions, seat availability, idempotency) and avoid session-level advisory locks because Hyperdrive pools per transaction. [C13] [C18] [C19] [C20] [C22]
- Each Neon HTTP query is a `fetch` subrequest. A booking confirmation plus auth reads is far below 50; a per-seat query loop would not be. Avoid N+1, keep client creation out of module scope, and keep global-scope work under 1 second. [C1] [C14]

## 6. Authentication risk (do not weaken security)

- Better Auth's Cloudflare guide requires `nodejs_compat` (default at date ≥ 2026-08-04), `advanced.ipAddress.ipAddressHeaders: ["cf-connecting-ip"]` because Workers do not populate `X-Forwarded-For`, and `advanced.backgroundTasks.handler: waitUntil` for non-critical work. A module-scope auth instance must not hold an open `pg` pool; use the HTTP driver. KV cannot serve as `secondaryStorage` (eventual consistency, 60-second minimum expiry, no atomic operations). [C23]
- Password hashing: scrypt defaults `N=16384, r=16, p=1, dkLen=64`, 16-byte salt, NFKC normalization, `salt:hex` format. 1.7.27 selects native `node:crypto` scrypt via the `node` export condition; unsupported runtimes fall back to pure-JS `@noble/hashes`. The pure-JS path caused intermittent Error 1102 on sign-up in issue #8860. [C27] [C28] [C29]
- **The 10 ms Free CPU budget is the blocking question.** Cloudflare reports ~2.2 ms average per Worker but 10–20 ms for authentication-class work. No official source quantifies native scrypt CPU on Workers or whether libuv thread-pool time counts against the budget. The ~4.5–5 s figure in issue #8860 is a bot comment, not a verified measurement. [C1] [C29]
- **Forbidden mitigations:** lowering `N`/`r`/`p`, removing the salt, replacing scrypt with a plain hash/HMAC, disabling password verification, or weakening CSRF/origin checks to save CPU.
- **Allowed mitigations if the gate fails:** verify the compatibility date and bundle so native scrypt is selected; use `node:crypto.scrypt` with *identical* parameters and `timingSafeEqual`; move non-critical work (mail enqueue, cleanup, rate-limit counters) into the durable outbox or `waitUntil`; reduce request-path schema work. If native scrypt still exceeds the budget, the only documented escalations are a paid plan with higher `cpu_ms` or moving auth off the Worker — both **outside** this project's Free-only constraint and therefore a maintainer decision, not an automatic fix. [C1] [C23] [C29]
- Cookies: set `baseURL` explicitly to the `workers.dev` HTTPS origin; do not trust `https://*.workers.dev`. Default attributes are `HttpOnly`, `Secure` on HTTPS, `SameSite=Lax`, `__Secure-` prefix (not `__Host-`). Keep `session.cookieCache` off unless necessary; sensitive routes should read authoritative state. Never log `Cookie`/`Set-Cookie`, invitation/reset URLs, guest-link credentials, or raw webhook bodies. [C25] [C26] [C27]

## 7. Email semantics

- Keep the durable encrypted Postgres outbox as the source of truth. Commit booking/seat writes first, enqueue, then attempt delivery in a guarded `try/catch`; a Worker CPU abort or Resend 429 must not change booking state or delete the mail row. `waitUntil()` is explicitly non-durable (30 s wall clock, may be cancelled) and must never be the only record of delivery. [C1] [C32] [C43]
- Keep `delivery_key` as the Resend `Idempotency-Key` (≤256 chars, 24 h window). Same key + same payload replays; same key + different payload returns 409; a staff resend is a new delivery and gets a fresh key. Handle both `{ data, error }` and thrown SDK errors. [C32] [C33]
- Resend Free quota is 100 emails/day (sent and received), plus 10 requests/second; a 429 must be classified as a mail failure. [C34]
- Webhook: use the raw body (`await c.req.text()`) before JSON parsing, read `webhook-id`/`webhook-timestamp`/`webhook-signature`, fail closed without a secret, and stamp `delivered_at` once using the provider message id. Do not log the raw body. [C37] [C32]
- Demo limitation: without a verified Resend domain, `onboarding@resend.dev` only delivers to the account owner's address. This is a **demo boundary**, not a production configuration. [C35] [C36]

## 8. Scheduled work: Cron first, Queues second

- Evaluate **one Cron Trigger** (`0 * * * *` or `*/5 * * * *`) calling `scheduled()` directly — no public route, no custom domain. It polls the Postgres outbox with the existing atomic claim (`FOR UPDATE SKIP LOCKED`), processes a small idempotent batch, and leaves failed rows for the next tick. 10 ms CPU and 15 min wall time apply; retries and overlap are **not documented**, so correctness must not depend on either. [C38] [C39] [C1]
- Do **not** use `ctx.waitUntil()` on a booking request as the mail path: 30 s wall time, not guaranteed, does not extend the CPU budget, and can be cancelled. [C43]
- Queues are available on Free (10k operations/day, 24 h non-configurable retention, retries and DLQ) but are **secondary plumbing**, not the durable store. Three operations per delivered message (write/read/delete) give roughly 3,300 messages/day before retries. Adopt only if a measured gate shows Cron cannot meet retry/backpressure needs. [C40] [C41] [C42]
- If a cron needs to call another Worker, use a Service Binding rather than same-zone `fetch()` (which fails without a custom domain). Do not assume Cloudflare Access identity propagates through a binding; authenticate explicitly. [C44]

## 9. Required verification gates

None of these gates has been run. Each must produce durable evidence under `.booking-work/evidence/b8.<n>/` and be cited in `docs/progress-tracker.md` before the corresponding implementation task can be marked complete.

| Gate | Acceptance criteria (starting state → action → expected result → evidence) |
| --- | --- |
| **G1 — Runtime and routing** | A built Vite app plus Hono API deployed as one Worker on `*.workers.dev` → request `/`, a deep SPA route, `/api/...`, and an unmatched path → the SPA shell renders with `dir="rtl"`, `/api` reaches Hono (no `index.html`), and no credential appears in a URL or log. Evidence: deployed URL, screenshots, Workers Logs excerpt. |
| **G2 — Database invariants through the Worker** | Isolated `booking_system_test` with a published showtime → run the existing live booking rehearsal through the Worker → atomic multi-seat claim, zero partial writes, 15-minute cutoff, idempotent replay, payload-mismatch conflict, showtime-cancel race, and subrequest count < 50 all pass. Evidence: `verify:booking-live` output and JSON under the evidence folder. |
| **G3 — Auth CPU budget** | Deployed Free Worker with Workers Logs → repeat real sign-in, invitation acceptance, password reset and session revocation, including modest concurrency → every invocation stays below 10 ms CPU with headroom and no `exceededCpu` / Error 1102; confirm native scrypt path without lowering parameters. Evidence: CPU timings, invocation statuses, configuration snapshot. **If it fails, stop and escalate — do not weaken hashing.** |
| **G4 — Cookies, sessions, roles** | Same deployed origin → sign in as `admin` and `operations`, inspect `Set-Cookie`, then exercise protected and cross-role routes → `HttpOnly`, `Secure`, `SameSite=Lax`, `__Secure-` prefix; 401/403 before any DB read; revocation after sign-out, deactivation and password reset. Evidence: headers, API responses, browser screenshot. |
| **G5 — Mail and webhook** | Local/test Resend adapter and a signature-verified webhook on the Worker → confirm a booking, resend by staff, replay a webhook, force a provider failure → one durable outbox row with encrypted recipient/body, unchanged booking and claims, `delivered_at` stamped once, no plaintext credential in logs, 429 handled as mail failure. Evidence: outbox projection, logs, webhook responses. |
| **G6 — Scheduled drain** | One Cron Trigger with pending outbox rows → two ticks, one forced failure, and a forced overlap → exactly one delivery per row, idempotent repeat, failed rows retried on the next tick, no `waitUntil` used for durable work, and small batches inside 10 ms CPU. Evidence: Cron Events, outbox rows, mail provider captures. |
| **G7 — Observability and rollback** | Workers Logs enabled with structured, sanitized logging → trigger a known-good version, deploy a bad version, then roll back → logs show no credential or contact detail, rollback restores the previous 100% deployment, and no data or binding is expected to roll back. Evidence: version ids, log queries, screenshots, forward-only migration note. |
| **G8 — Free quota behavior** | Deployed Free Worker with Observability → review request count, Hyperdrive/Neon query count, log ingestion, and the documented Error 1027 behavior → quotas are far below limits and a threshold check exists; no paid upgrade is implied. Evidence: dashboard export and a written threshold note. |

## 10. Source conflicts and stale documentation

| Conflict | Resolution used here |
| --- | --- |
| A Queues tutorial says "You need a Workers Paid plan to enable Queues" [stale tutorial] | The 2026-02-04 changelog, Queues overview, pricing and limits pages all say Free includes Queues. Treat the tutorial as stale. [C40] [C41] [C42] |
| Workers Logs table still shows "200,000/day, 3 days" for Free | That table is explicitly time-boxed to before 2026-12-01. From 2026-12-01 use 0.5 GB/day ingestion, 7-day retention, no extra ingestion on Free. [C45] [C46] |
| Cached snippets say "3 Cron Triggers per Worker" or "250 per account" | Current limits page says no per-Worker cap and 5 Cron Triggers per account on Free. [C1] [C38] |
| A DLQ page says 4-day persistence; Queues limits say 24 h on Free | Use the current Free limit (24 h, non-configurable) and record DLQ retention as unresolved. [C42] |
| Current Drizzle docs describe the v1 line (`drizzle-orm/postgres/neon-http`, `pipeline`, `parallel`) | This app uses 0.45.4; rely on the pinned package source for `db.batch()` behavior. [C16] [C17] |
| Issue #8860 bot comment claims ~4.5–5 s CPU for pure-JS scrypt | Not a maintainer or Cloudflare measurement; record as unverified and require G3. [C29] |
| Local Node 24 vs deployed `workerd` | Do not assume parity; validate runtime-sensitive behavior in `cf dev` (or `wrangler dev` in a Wrangler project) and deployed. [C48] [C49] |
| Gradual deployments might be Paid-only | No plan restriction is documented, but absence is not proof. Verify in the dashboard; do not design a release around it. [C47] |

## 11. Official sources

All accessed **2026-12-01**. Installed source links are pinned to the repository's versions.

- **[C1]** <https://developers.cloudflare.com/workers/platform/limits/>
- **[C2]** <https://developers.cloudflare.com/workers/runtime-apis/nodejs/>
- **[C3]** <https://developers.cloudflare.com/workers/runtime-apis/nodejs/fs/>
- **[C4]** <https://developers.cloudflare.com/workers/runtime-apis/nodejs/net/>
- **[C5]** <https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/>
- **[C6]** <https://developers.cloudflare.com/workers/static-assets/>
- **[C7]** <https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/>
- **[C8]** <https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/>
- **[C9]** <https://developers.cloudflare.com/workers/wrangler/configuration/>
- **[C10]** <https://developers.cloudflare.com/workers/configuration/secrets/>
- **[C11]** <https://hono.dev/docs/getting-started/cloudflare-workers>
- **[C12]** <https://hono.dev/examples/better-auth-on-cloudflare>
- **[C13]** <https://neon.tech/docs/guides/cloudflare-workers>
- **[C14]** <https://neon.tech/docs/serverless/serverless-driver>
- **[C15]** <https://neon.tech/docs/connect/choose-connection>
- **[C16]** <https://orm.drizzle.team/docs/connect-neon>
- **[C17]** <https://cdn.jsdelivr.net/npm/drizzle-orm@0.45.4/neon-http/session.js>
- **[C18]** <https://developers.cloudflare.com/hyperdrive/>
- **[C19]** <https://developers.cloudflare.com/hyperdrive/concepts/how-hyperdrive-works/>
- **[C20]** <https://developers.cloudflare.com/hyperdrive/platform/pricing/>
- **[C21]** <https://developers.cloudflare.com/hyperdrive/platform/limits>
- **[C22]** <https://developers.cloudflare.com/hyperdrive/reference/faq/>
- **[C23]** <https://better-auth.com/docs/guides/cloudflare>
- **[C24]** <https://better-auth.com/docs/integrations/hono>
- **[C25]** <https://better-auth.com/docs/reference/security>
- **[C26]** <https://better-auth.com/docs/concepts/cookies>
- **[C27]** <https://raw.githubusercontent.com/better-auth/better-auth/v1.7.27/packages/better-auth/src/crypto/password.ts>
- **[C28]** <https://github.com/better-auth/utils/commit/1639b0d>
- **[C29]** <https://github.com/better-auth/better-auth/issues/8860>
- **[C30]** <https://developers.cloudflare.com/workers/tutorials/send-emails-with-resend/>
- **[C31]** <https://resend.com/docs/send-with-cloudflare-workers>
- **[C32]** <https://raw.githubusercontent.com/resend/resend-node/v6.41.0/src/resend.ts>
- **[C33]** <https://resend.com/docs/dashboard/emails/idempotency-keys>
- **[C34]** <https://resend.com/docs/api-reference/rate-limit>
- **[C35]** <https://resend.com/docs/dashboard/domains/introduction>
- **[C36]** <https://resend.com/docs/knowledge-base/403-error-resend-dev-domain>
- **[C37]** <https://resend.com/docs/webhooks/verify-webhooks-requests>
- **[C38]** <https://developers.cloudflare.com/workers/configuration/cron-triggers/>
- **[C39]** <https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/>
- **[C40]** <https://developers.cloudflare.com/changelog/post/2026-02-04-queues-free-plan/>
- **[C41]** <https://developers.cloudflare.com/queues/platform/pricing/>
- **[C42]** <https://developers.cloudflare.com/queues/platform/limits/>
- **[C43]** <https://developers.cloudflare.com/workers/runtime-apis/context/#waituntil>
- **[C44]** <https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/>
- **[C45]** <https://developers.cloudflare.com/workers/observability/logs/workers-logs/>
- **[C46]** <https://developers.cloudflare.com/observability/pricing/>
- **[C47]** <https://developers.cloudflare.com/workers/versions-and-deployments/>
- **[C48]** <https://developers.cloudflare.com/workers/local-development/>
- **[C49]** <https://developers.cloudflare.com/cf/projects/cloudflare-config/>
- **[C50]** <https://developers.cloudflare.com/cf/get-started/first-worker/>
