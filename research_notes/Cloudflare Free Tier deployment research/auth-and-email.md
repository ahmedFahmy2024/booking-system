# Authentication and Email Delivery on Cloudflare Workers (Free Plan) — verified 2026-12-01

Scope: Better Auth ^1.7.27 (Drizzle + Neon, email/password staff auth, HTTP-only secure cookies, sessions, 24h invitations, password reset + session revocation, active-role checks) and `resend` ^6.41.0 (durable Postgres `mail_messages` outbox, `delivery_key` idempotency, signature-verified `email.delivered` webhook). Only official docs (better-auth.com, resend.com/docs, developers.cloudflare.com) and official package source were treated as authoritative. GitHub issues in the official Better Auth repository are labelled as such, not as documentation.

---

## Key Question 1 — Better Auth on Workers: integration, adapter/plugin, crypto APIs, `nodejs_compat`, known incompatibility

### Takeaway
Better Auth publishes an official Cloudflare Workers guide: it requires Node.js APIs (`node:crypto`, `AsyncLocalStorage`), works with `nodejs_compat`, and requires an HTTP-based database driver rather than a module-scope `pg` pool. Version 1.7.27 already contains the fix for the known Workers CPU bug: its password helper selects native `node:crypto` scrypt under the `node` export condition. No Better Auth-owned Cloudflare adapter/plugin was found in official docs.

### Cited Findings
- The official Cloudflare guide states Better Auth uses Node.js APIs such as `node:crypto` and `AsyncLocalStorage`; Workers enable Node compatibility by default for compatibility dates `>= 2026-08-04`, otherwise add `compatibility_flags: ["nodejs_compat"]` — [Better Auth Cloudflare guide](https://better-auth.com/docs/guides/cloudflare).
- The same guide says Workers add variables/secrets to `process.env` from compatibility date `2025-04-01`; for earlier dates read `env` from `cloudflare:workers` and pass `secret: env.BETTER_AUTH_SECRET` — [Better Auth Cloudflare guide](https://better-auth.com/docs/guides/cloudflare).
- The guide recommends `advanced.ipAddress.ipAddressHeaders: ["cf-connecting-ip"]` because Workers do not populate `X-Forwarded-For` for the client address, so the built-in rate limiter otherwise falls back to one shared bucket per path — [Better Auth Cloudflare guide](https://better-auth.com/docs/guides/cloudflare).
- The guide recommends `advanced.backgroundTasks.handler: waitUntil` from `cloudflare:workers` for non-critical post-response work — [Better Auth Cloudflare guide](https://better-auth.com/docs/guides/cloudflare).
- The guide explicitly warns that a module-scope auth instance cannot hold a client with open connections (`pg`, `mysql2`) even via Hyperdrive; use a driver that queries over HTTP — [Better Auth Cloudflare guide](https://better-auth.com/docs/guides/cloudflare).
- The guide says Workers KV is eventually consistent, has a 60-second minimum expiry, and has no atomic operations, so it cannot satisfy the `secondaryStorage` contract — [Better Auth Cloudflare guide](https://better-auth.com/docs/guides/cloudflare).
- Official Hono integration exists at [better-auth.com/docs/integrations/hono](https://better-auth.com/docs/integrations/hono) (referenced by this repository's `docs/build-plan.md`); no separate Better Auth-owned Cloudflare adapter/plugin appears in the official Cloudflare guide. A community package named `better-auth-cloudflare` exists but is **not** official and was not treated as authoritative — [search result, non-authoritative](https://github.com/zpg6/better-auth-cloudflare).
- Password hashing is scrypt by default; `emailAndPassword.password` accepts custom `hash`/`verify` functions — [Security reference](https://better-auth.com/docs/reference/security), [Options reference](https://better-auth.com/docs/reference/options), [Email & Password guide](https://better-auth.com/docs/authentication/email-password).
- The v1.7.27 source `packages/better-auth/src/crypto/password.ts` delegates to `@better-auth/utils/password`, whose comment says the `node` export condition selects native `node:crypto scrypt` (libuv thread pool, non-blocking) and unsupported runtimes fall back to `@noble/hashes` scrypt (pure JS) — [official source at v1.7.27](https://raw.githubusercontent.com/better-auth/better-auth/v1.7.27/packages/better-auth/src/crypto/password.ts).
- Official `@better-auth/utils` commit adding the password module documents parameters `N: 16384, r: 16, p: 1, dkLen: 64`, a 16-byte hex salt, `salt:hex` format, NFKC normalization, async `node:crypto.scrypt` with `maxmem: 128 * N * r * 2`, and cross-compatibility between native and noble implementations — [official package source commit](https://github.com/better-auth/utils/commit/1639b0d).
- Session/cookie signing uses Web Crypto HMAC-SHA256 (`getWebcryptoSubtle`) and XChaCha20-Poly1305 via `@noble/ciphers`; session token randomness comes from `createRandomStringGenerator("a-z","0-9","A-Z","-_")` in `@better-auth/utils/random` — [official source](https://raw.githubusercontent.com/better-auth/better-auth/v1.7.27/packages/better-auth/src/crypto/index.ts), [official source](https://raw.githubusercontent.com/better-auth/better-auth/v1.7.27/packages/better-auth/src/crypto/random.ts).
- Cloudflare supports all `node:crypto` APIs with exceptions that include `argon2`/`argon2Sync` (unsupported) and `randomUUIDv7`; Web Crypto is available without the flag — [Cloudflare Node crypto docs](https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/).
- A closed official issue (#8860, opened 2026-03-31, closed 2026-04-01 by PR #8685) reported intermittent "Worker exceeded CPU time limit" on `POST /api/auth/sign-up/email` with Better Auth 1.4.18 because pure-JS `@noble/hashes` scrypt was near/over the Workers CPU budget; a maintainer said the fix would ship in the next release — [official issue tracker](https://github.com/better-auth/better-auth/issues/8860). A bot comment in the same thread claims ~4.5–5 s CPU for pure-JS scrypt on Workers; **this is a bot claim, not a maintainer measurement** and was not independently verified.

### Inferences
- For this stack, set compatibility date `>= 2026-08-04` (or `nodejs_compat` on an earlier date) so the native scrypt path is selected; do not switch to Argon2 on Workers because Cloudflare explicitly does not support `argon2`.
- Use a Neon HTTP/fetch-based driver through Drizzle, not a long-lived `pg` Pool created at module scope; put `BETTER_AUTH_SECRET`, `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, and database credentials in Wrangler secrets / `.dev.vars`.
- Set `baseURL` explicitly and configure `cf-connecting-ip` for the built-in rate limiter; otherwise invitation/reset brute-force protection is weaker on Workers.
- The known incompatibility is version-specific: 1.7.27 source already contains the native-scrypt selection that issue #8860 requested.

### Gaps
- No official doc explicitly states that Cloudflare's module resolution sets the `node` export condition for `@better-auth/utils/password`; confirm with a deployed Worker/bundle inspection before relying on the native path.
- Exact session-token length and whether session tokens are hashed at rest in Better Auth 1.7.27 were not verified from official source.
- No other Better Auth-in-Worker incompatibility was found in official docs, but absence of evidence is not proof of absence.

---

## Key Question 2 — CPU budget risk and safe verification gate

### Takeaway
Free Workers allow only 10 ms CPU per HTTP request (and per Cron Trigger); Cloudflare reports ~2.2 ms average per Worker and 10–20 ms for heavier auth/SSR work. Scrypt at Better Auth's defaults is deliberately expensive; the known pure-JS failure mode was fixed by native `node:crypto` scrypt in 1.7.27, but whether native thread-pool hashing fits inside the 10 ms CPU accounting on Free must be measured on a deployed Worker.

### Cited Findings
- Free plan: 10 ms CPU per HTTP request and per Cron Trigger; 100,000 requests/day; 50 subrequests/request; 6 simultaneous outgoing connections; 128 MB memory; 1 s startup; error 1102 ("Worker exceeded resource limits", invocation outcome `exceededCpu`) when exceeded — [Cloudflare Workers Limits](https://developers.cloudflare.com/workers/platform/limits/).
- "Waiting on network requests (such as `fetch()` calls, KV reads, or database queries) does not count toward CPU time"; "The average Worker uses approximately 2.2 ms per request. Heavier workloads that handle authentication, server-side rendering, or parse large payloads typically use 10-20 ms" — [Cloudflare Workers Limits](https://developers.cloudflare.com/workers/platform/limits/).
- Isolates have "some built-in flexibility" for infrequent overruns but terminate consistent overruns; Paid plan can raise `cpu_ms` up to 300,000 ms — [Cloudflare Workers Limits](https://developers.cloudflare.com/workers/platform/limits/).
- Monitoring: Workers Logs show CPU time and wall time in invocation logs; Tail Workers/Logpush include top-level CPU/wall time in Workers Trace Events; DevTools CPU profiling is available; invocation outcome `exceededCpu` is surfaced under Metrics → Errors → Invocation Statuses — [Cloudflare Workers Limits](https://developers.cloudflare.com/workers/platform/limits/), [CPU profiling](https://developers.cloudflare.com/workers/observability/dev-tools/cpu-usage/).
- Better Auth's documented scrypt default is memory-hard/CPU-intensive; customisation is only through `emailAndPassword.password.hash` and `.verify` functions — no first-party numeric `N`/`r`/`p` option appears in the official options reference — [Security reference](https://better-auth.com/docs/reference/security), [Options reference](https://better-auth.com/docs/reference/options).
- Default parameters in official source: `N=16384, r=16, p=1, dkLen=64`, 16-byte salt, NFKC normalisation; native implementation uses async `scrypt` with `maxmem = 128*N*r*2` — [official package source](https://github.com/better-auth/utils/commit/1639b0d).
- Issue #8860 reporter observed intermittent CPU-limit failures on sign-up with pure-JS scrypt and reports that a custom `hash`/`verify` using native `node:crypto` scrypt with **the same parameters** resolves it — [official issue tracker](https://github.com/better-auth/better-auth/issues/8860).
- Bot comment in issue #8860 claims pure-JS scrypt costs ~4.5–5 s CPU on Workers; not confirmed by a maintainer or Cloudflare — [official issue tracker](https://github.com/better-auth/better-auth/issues/8860).

### Inferences
- Quantified comparison: official Cloudflare numbers put the Free CPU allowance at 10 ms, average Worker work at ~2.2 ms, and auth-class work at 10–20 ms — i.e., a typical auth request can exceed the entire Free allowance. The separate ~4.5–5 s figure for pure-JS scrypt is unverified bot commentary but directionally explains issue #8860.
- Must NOT weaken: keep `N=16384, r=16, p=1, dkLen=64`, a fresh cryptographically random 16-byte salt per password, NFKC normalisation, `salt:hex` compatibility format, password length limits (defaults 8–128), and constant-time comparison semantics. Do not replace scrypt with a plain SHA/HMAC, do not lower cost parameters, and do not disable password verification to save CPU. The repository's existing `revokeSessionsOnPasswordReset`-style security behaviour is unaffected by the hash choice.
- Safe verification gate: deploy the actual Worker on Free with Workers Logs/Logpush enabled; exercise real `POST /api/auth/sign-in/email`, staff invite acceptance (password creation), `POST /api/auth/request-password-reset` and `POST /api/auth/reset-password`; record per-invocation CPU time and `exceededCpu` outcomes over repeated trials (and under modest concurrency). Pass only if every auth path stays well below 10 ms with headroom, and if no 1102 responses occur. Because DB/fetch wait time is excluded from CPU, a slow Neon query does not invalidate the CPU measurement but still needs separate latency testing.
- If CPU is exceeded, non-weakening options: (a) verify compatibility date ≥ 2026-08-04 / `nodejs_compat` and bundle inspection so native scrypt (not noble JS) is used; (b) if overriding, use async `node:crypto.scrypt` with identical parameters and `timingSafeEqual`, never reduced cost; (c) move non-critical work (email enqueue/send, cleanup, rate-limit counters) into `waitUntil` or the durable outbox drain, keeping only password verification on the request path; (d) avoid heavy request-path schema work (Cloudflare recommends Zod ≥ 4.5.0 for memory); (e) if native scrypt still exceeds 10 ms on Free, the only docs-supported escalation is a paid plan with higher `cpu_ms` or moving auth off the Worker — both outside the stated Free-only constraint, so treat as a decision point rather than an automatic fix.

### Gaps
- No official source quantifies native `node:crypto` scrypt CPU time on Workers, nor confirms whether libuv thread-pool CPU counts toward the 10 ms invocation budget.
- No official benchmark exists for Better Auth's session-token generation on Workers.
- Exact headroom threshold (e.g. "<5 ms") is an engineering recommendation, not an official Cloudflare number.

---

## Key Question 3 — Cookies and sessions on Workers

### Takeaway
Better Auth 1.7.27 sets `HttpOnly`, `Secure` (for HTTPS/production), and `SameSite=Lax` by default, prefixes secure cookie names with `__Secure-` (not `__Host-`), and signs the session cookie with `BETTER_AUTH_SECRET`. A same-origin Worker + static-assets deployment is the recommended pattern; sessions remain in Postgres through the Drizzle adapter when no secondary storage is configured.

### Cited Findings
- Official docs: session cookies use `SameSite=Lax`, `httpOnly`, and `secure` when the base URL uses HTTPS; `defaultCookieAttributes` can override — [Security reference](https://better-auth.com/docs/reference/security), [Options reference](https://better-auth.com/docs/reference/options).
- Official docs: all cookies are `httpOnly` and `secure` in production; `useSecureCookies: true` forces Secure everywhere; default cookie names are `better-auth.session_token`, `session_data` (only with cookie cache), and `dont_remember` — [Cookies guide](https://better-auth.com/docs/concepts/cookies).
- v1.7.27 source: cookie name is `${cookiePrefix}.${cookieName}` (default prefix `better-auth`) with `__Secure-` prepended when secure; attributes are `secure`, `sameSite: "lax"`, `path: "/"`, `httpOnly: true`, plus configured overrides — [official source](https://raw.githubusercontent.com/better-auth/better-auth/v1.7.27/packages/better-auth/src/cookies/index.ts).
- The same source defines both `SECURE_COOKIE_PREFIX = "__Secure-"` and `HOST_COOKIE_PREFIX = "__Host-"` in helpers, but `createCookieGetter` applies only the `__Secure-` prefix — so `__Host-` is **not** the default — [official source](https://raw.githubusercontent.com/better-auth/better-auth/v1.7.27/packages/better-auth/src/cookies/cookie-utils.ts).
- The primary `session_token` is an opaque, secret-signed identifier; `session_data` exists only when `session.cookieCache` is enabled (compact = base64url + HMAC, jwt = HS256, jwe = encrypted) — [Cookies guide](https://better-auth.com/docs/concepts/cookies), [official source](https://raw.githubusercontent.com/better-auth/better-auth/v1.7.27/packages/better-auth/src/cookies/index.ts).
- v1.7.27 writes the session cookie via `ctx.setSignedCookie(...)` using `ctx.context.secret`; sensitive endpoints use `getAuthoritativeSessionFromCtx` with `disableCookieCache: true` so a cached/revoked session cannot authorise sensitive work — [official source](https://raw.githubusercontent.com/better-auth/better-auth/v1.7.27/packages/better-auth/src/cookies/index.ts), [official source](https://raw.githubusercontent.com/better-auth/better-auth/v1.7.27/packages/better-auth/src/api/routes/session.ts).
- `baseURL` is trusted by default; additional origins can be static, dynamic, or wildcard (`https://*.example.com`); explicitly set `baseURL` rather than relying on request inference — [Options reference](https://better-auth.com/docs/reference/options).
- CSRF protection validates `Origin` against trusted origins, uses Fetch Metadata for first-login CSRF, and rejects untrusted origins; `disableCSRFCheck`/`disableOriginCheck` are explicitly security risks — [Security reference](https://better-auth.com/docs/reference/security).
- Safari ITP blocks third-party cookies when frontend and API are on different domains; recommended fixes are a reverse proxy on the frontend origin or a shared parent domain — [Cookies guide](https://better-auth.com/docs/concepts/cookies).
- Sessions are stored in the database (or secondary storage) by default, expire after 7 days, and refresh after `updateAge` (1 day); revocation is supported — [Security reference](https://better-auth.com/docs/reference/security).
- Cloudflare Workers `Headers.getSetCookie()` is standard; Better Auth v1.7.27 scrubs stale `Set-Cookie` entries so a valid session cookie does not leak to proxy/LB logs or observability tools — [official source](https://raw.githubusercontent.com/better-auth/better-auth/v1.7.27/packages/better-auth/src/cookies/index.ts).
- Better Auth's logger defaults to level `warn` and supports `disabled` and a custom `log` function — [Options reference](https://better-auth.com/docs/reference/options). Cloudflare caps log data at 256 KB per request — [Cloudflare Workers Limits](https://developers.cloudflare.com/workers/platform/limits/).

### Inferences
- Configure `baseURL: "https://<name>.<account>.workers.dev"` explicitly; that origin is automatically trusted. If static assets and API truly share the same Worker origin, cookies are first-party and no `crossSubDomainCookies` is needed. Avoid broad wildcard trust such as `https://*.workers.dev`, which would trust unrelated Workers subdomains.
- With a static `https://` baseURL, Secure is set automatically; `HttpOnly` and `SameSite=Lax` are default. If a demo uses `http://` locally, `useSecureCookies: true` can force Secure, but local plain-HTTP browsers will not store it.
- Keep `session.cookieCache` disabled unless needed; if enabled, sensitive operations should force an authoritative DB read. With no `secondaryStorage`, Postgres/Drizzle is the session authority, satisfying revocation requirements.
- To avoid credential leakage: never log `Cookie`/`Set-Cookie` headers, request bodies, invitation/reset URLs, or tokens; keep Better Auth logger at `warn`/custom-sanitised; do not enable Resend `RESEND_DEBUG` in production; do not log raw webhook bodies on signature failure.

### Gaps
- No official source explicitly confirms Better Auth's cookie behaviour for a `*.workers.dev` origin beyond generic HTTPS `baseURL` rules; a deployed browser check of `Set-Cookie` attributes is still required.
- No official statement was found that Better Auth sets `__Host-` by default; source evidence indicates it does not.

---

## Key Question 4 — Resend SDK on Workers

### Takeaway
Both Cloudflare and Resend publish official guidance showing the `resend` Node SDK running directly in a Worker using global `fetch`; no REST rewrite is required. v6.41.0 sets idempotency keys via the `Idempotency-Key` header and returns `{ data, error }`, but can also throw in some cases, so callers should handle both.

### Cited Findings
- Cloudflare's official tutorial installs `npm i resend` and uses `new Resend(env.RESEND_API_KEY)` plus `await resend.emails.send({...})` inside a Worker `fetch` handler; API key stored with `wrangler secret put RESEND_API_KEY` — [Cloudflare tutorial](https://developers.cloudflare.com/workers/tutorials/send-emails-with-resend/).
- Resend's official Cloudflare Workers guide uses `import { Resend } from 'resend'` inside `export default { async fetch(request, env, context) { ... } satisfies ExportedHandler<Env, ExecutionContext>` — [Resend guide](https://resend.com/docs/send-with-cloudflare-workers).
- Official SDK source v6.41.0: `fetchRequest()` calls global `fetch(...)`, uses `Headers`, `JSON.stringify`, `response.json()`; `process` access is guarded with `typeof process !== 'undefined'`, so no Node HTTP/TCP module is used — [official SDK source](https://raw.githubusercontent.com/resend/resend-node/v6.41.0/src/resend.ts).
- `Resend.post()` sets `Idempotency-Key` from `options.idempotencyKey`; successful calls return `{data, error:null}`, API errors return `{data:null, error}`; network failures are caught and returned as `{data:null, error:{name:'application_error', statusCode:null, message:'Unable to fetch data. The request could not be resolved.'}}` — [official SDK source](https://raw.githubusercontent.com/resend/resend-node/v6.41.0/src/resend.ts).
- SDK can still throw on a missing API key in the constructor; an aborted signal is rethrown in the error path; `RESEND_DEBUG === 'true'` logs API errors — [official SDK source](https://raw.githubusercontent.com/resend/resend-node/v6.41.0/src/resend.ts).
- Idempotency: keys are ≤256 characters, unique per API request, retained 24 hours; recommended format `<event-type>/<entity-id>`; same key + same payload returns the original response without resending — [Resend idempotency docs](https://resend.com/docs/dashboard/emails/idempotency-keys), [Resend Cloudflare guide](https://resend.com/docs/send-with-cloudflare-workers).
- Idempotency error responses: `400 invalid_idempotency_key`; `409 invalid_idempotent_request` if the key was used with a different payload; `409 concurrent_idempotent_requests` (safe to retry later) — [Resend idempotency docs](https://resend.com/docs/dashboard/emails/idempotency-keys).
- Default rate limit is 10 requests/second per team across all API keys; exceeding returns 429; use a queue to smooth bursts — [Resend usage limits](https://resend.com/docs/api-reference/rate-limit).
- Free plan email quota is 100/day and 3,000/month (sent and received count); daily quota resets at midnight UTC; exceeding returns `429` with `daily_quota_exceeded` or `monthly_quota_exceeded` — [Resend usage limits](https://resend.com/docs/api-reference/rate-limit), [Resend pricing FAQ](https://resend.com/docs/knowledge-base/what-is-resend-pricing).

### Inferences
- Keep the installed SDK; a raw `fetch('/emails', { headers: { 'Idempotency-Key': delivery_key } })` rewrite is unnecessary for Workers and would add contract risk.
- Because the SDK both returns `error` and can throw, wrap calls in `try/catch` **and** check `{ data, error }`; classify 429/5xx as retryable, keep the durable row on failure, and never let a mail failure change booking state.
- A staff "resend" intentionally sends a new message: give it a fresh `delivery_key`; never reuse a key whose payload changed (409), and never regenerate the key on an automatic retry inside the 24-hour idempotency window.
- 100 emails/day is a hard Free-plan ceiling that includes inbound messages; the durable outbox/drain should rate-limit and batch below this, and a quota 429 must be treated as a mail failure, not a booking failure.

### Gaps
- No official statement explicitly says "the Node SDK is supported on Cloudflare Workers", but both Cloudflare's and Resend's tutorials demonstrate exactly that; bundle/deploy verification is still advised.
- No official detail on idempotency-key behaviour after the 24-hour window beyond "keys are kept for 24 hours".

---

## Key Question 5 — Sender-domain requirements without a paid custom domain; webhook verification on Workers

### Takeaway
Without a verified custom domain, Resend's `onboarding@resend.dev` sender can only email the account owner's address; arbitrary recipients require a domain you own with DNS records verified. Webhook verification via `resend.webhooks.verify()` uses Standard Webhooks (`standardwebhooks` package) and raw body, and is likely Worker-compatible, but timestamp tolerance and Web Crypto internals were not verifiable from the allowed sources.

### Cited Findings
- `onboarding@resend.dev` can only send testing emails to the Resend account owner's own address; sending to other recipients returns a 403 with a message directing you to verify a domain — [Resend 403 error guide](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain).
- "Resend sends emails using a domain you own (i.e., not a shared or public domain). You must add and verify at least one domain to send emails with Resend" — [Verified domains](https://resend.com/docs/dashboard/domains/introduction). Cloudflare's tutorial describes adding DKIM, SPF and DMARC records and clicking "Verify DNS Records" — [Cloudflare tutorial](https://developers.cloudflare.com/workers/tutorials/send-emails-with-resend/).
- Resend's official Cloudflare guide uses test addresses `delivered@resend.dev`, `bounced@resend.dev`, `complained@resend.dev`, `suppressed@resend.dev` to simulate delivery events without harming domain reputation, and calls `onboarding@resend.dev` test-only — [Resend Cloudflare guide](https://resend.com/docs/send-with-cloudflare-workers).
- Webhook verification: use the raw request body (`await req.text()`) because re-serialising JSON breaks the signature; `resend.webhooks.verify({ payload, headers: { id, timestamp, signature }, webhookSecret })` throws on invalid and returns parsed payload on success; Svix libraries are the alternative — [Verify Webhooks Requests](https://resend.com/docs/webhooks/verify-webhooks-requests).
- Official SDK source v6.41.0: `Webhooks.verify()` constructs `new Webhook(secret)` from `standardwebhooks` and maps input headers to `webhook-id`, `webhook-timestamp`, `webhook-signature` — [official SDK source](https://raw.githubusercontent.com/resend/resend-node/v6.41.0/src/webhooks/webhooks.ts).
- Cloudflare supports Web Crypto (HMAC-SHA-256) without `nodejs_compat`; with the flag, `node:crypto` is fully supported except listed exceptions — [Node.js crypto docs](https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/), [Web Crypto docs](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/).

### Inferences
- For a Free-plan demo with no custom domain: use `from: onboarding@resend.dev` and restrict every recipient to the Resend account owner's email (staff demo account). Invitations/password resets to arbitrary staff addresses will 403; use the local/test adapter outside that address or add a verified domain for a real demo.
- In a Hono Worker, obtain the raw body once with `await c.req.text()` and pass it to `verify()` before any JSON parsing; read `svix-id`/`svix-timestamp`/`svix-signature` headers; fail closed on missing secret or invalid signature and do not log the raw body.
- Signature verification itself is small CPU and one subrequest-free operation, so it fits the Worker CPU budget; the main risk is raw-body handling and bundling of `standardwebhooks`.

### Gaps
- Timestamp tolerance for Standard Webhooks was not verified from any of the allowed official sources; do not quote a specific tolerance window without checking `standardwebhooks` package source.
- Whether `standardwebhooks` uses Web Crypto exclusively or needs `node:crypto` polyfills in a Worker bundle was not verified from allowed sources; requires a deployed smoke test.
- No official Resend statement specifically says webhook signature verification works on Cloudflare Workers.

---

## Key Question 6 — Failure semantics under Worker constraints

### Takeaway
No Worker-specific constraint was found that requires changing the durable-outbox semantics. The real threats are the 10 ms CPU limit (error 1102 can abort mid-request), the non-durable nature of `waitUntil`, the 50-subrequest/6-connection limits, and the 100k/day request cap — all of which reinforce keeping the Postgres outbox as the source of truth.

### Cited Findings
- Free limits relevant to failure semantics: 10 ms CPU/request and Cron Trigger, 50 subrequests/request, 6 simultaneous open connections, 100,000 requests/day; exceeding the daily request cap yields Error 1027 with configurable fail-open/fail-closed routing — [Cloudflare Workers Limits](https://developers.cloudflare.com/workers/platform/limits/).
- `waitUntil()` extends execution up to 30 seconds after the response/client disconnect, but outstanding work may be cancelled on disconnect, runtime updates, crashes, or resource pressure; it is not a durability guarantee — [Cloudflare Workers Limits](https://developers.cloudflare.com/workers/platform/limits/).
- Cloudflare recommends moving expensive computation to Durable Objects or chunking across requests when CPU limits are hit — [Cloudflare Workers Limits](https://developers.cloudflare.com/workers/platform/limits/).
- Better Auth recommends `waitUntil` for non-critical email sending and warns against awaiting email within auth callbacks to avoid timing attacks — [Email & Password guide](https://better-auth.com/docs/authentication/email-password), [Options reference](https://better-auth.com/docs/reference/options).
- Resend SDK returns `{data,error}` and catches fetch failures; quota/rate failures are 429; idempotency returns the original response for the same key/payload within 24 hours — [SDK source](https://raw.githubusercontent.com/resend/resend-node/v6.41.0/src/resend.ts), [Usage limits](https://resend.com/docs/api-reference/rate-limit), [Idempotency](https://resend.com/docs/dashboard/emails/idempotency-keys).
- Better Auth v1.7.27 scrubs stale `Set-Cookie` headers specifically to prevent valid session tokens reaching logs/observability — [official source](https://raw.githubusercontent.com/better-auth/better-auth/v1.7.27/packages/better-auth/src/cookies/index.ts).

### Inferences
- **Email failure must not change booking state:** keep the existing pattern — commit booking/seat writes first, enqueue to Postgres, then attempt delivery in a guarded `try/catch`; a Worker CPU 1102 or Resend 429 must leave the booking unchanged and the mail row retained. Avoid putting the provider call in `waitUntil` as the only record; the DB row, not the in-flight promise, is the durable truth. If a drain runs as a Cron Trigger, note its CPU limit is also 10 ms on Free, so process small batches.
- **Webhook stamps `delivered_at` once:** verify signature on raw body, then use the provider message id with a DB uniqueness/idempotent update; retries are natural and Worker subrequest limits are not a threat. Do not log the raw body or headers on failure.
- **Resend reuses the same link:** preserve `delivery_key` across retries inside the 24-hour window; issue a new key only for an explicit staff resend. Exceeding 24 hours may allow a duplicate message, so durable key storage remains necessary.
- **No plaintext credential in logs:** keep invitation/reset URLs and guest-link credentials out of `console.log`, Better Auth custom logger output, error messages, and webhook failure logs; Cloudflare logs include request metadata and headers, so avoid putting credentials in URLs/headers where possible.

### Gaps
- No official source addresses how a 1102 CPU termination interacts with an already-issued Postgres transaction; assume the request can be aborted at any point and rely on transactional writes plus durable outbox.
- No official guidance was found on optimal mail-drain batch size under the 10 ms Cron CPU limit; measure with observability.
- These are inferences from platform limits, not a Cloudflare/Resend endorsement of this exact architecture.
