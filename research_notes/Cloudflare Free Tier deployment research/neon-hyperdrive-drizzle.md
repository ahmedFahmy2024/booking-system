# Neon / Hyperdrive / Drizzle connectivity research for Cloudflare Workers (verified 2026-12-01)

Scope constraint honored: only official documentation (developers.cloudflare.com, neon.tech/docs, orm.drizzle.team) and the pinned npm package source were used as evidence. The GitHub issue linked below is explicitly marked as non-authoritative community evidence. Installed versions in this repo: `@neondatabase/serverless` ^1.2.1, `drizzle-orm` ^0.45.4 with `drizzle-orm/neon-http`. Free Plan only; no driver migration assumed.

## Key Question 1 — Can `@neondatabase/serverless` HTTP mode (`neon(connectionString)`) run unchanged on Workers? What do the official guides say about `nodejs_compat` / WebSocket bindings, and what is the HTTP vs WebSocket difference?

### Takeaway
Yes: Neon's official Cloudflare Workers guide includes a serverless-driver path (no Hyperdrive), and Neon's driver docs say the HTTP `neon()` function uses `fetch` and "doesn't need WebSockets". Hyperdrive is Neon's *recommended* alternative, but it is not a prerequisite for using `@neondatabase/serverless` on Workers. HTTP is best for one-shot queries and non-interactive transactions; WebSocket (`Pool`/`Client`) is for interactive transactions/sessions and `pg` compatibility, and on Workers such objects must be created, used, and closed inside a single request handler.

### Cited Findings
- Neon's "Use Neon with Cloudflare Workers" guide documents two approaches: Hyperdrive (recommended, uses native drivers like `node-postgres`) and the Neon serverless driver (HTTP or WebSockets). The serverless-driver path installs `@neondatabase/serverless`, sets `DATABASE_URL` in `.dev.vars` locally, and uses `npx wrangler secret put DATABASE_URL` for deployment; the guide explicitly recommends the **pooled** connection string for that path. — [Neon: Use Neon with Cloudflare Workers](https://neon.tech/docs/guides/cloudflare-workers)
- The same guide's serverless-driver Worker example uses `new Client(env.DATABASE_URL)` (WebSocket-style `Client`) and shows **no** `nodejs_compat` flag, whereas its Hyperdrive example adds `compatibility_flags: ["nodejs_compat"]` and `localConnectionString`. — [Neon: Use Neon with Cloudflare Workers](https://neon.tech/docs/guides/cloudflare-workers)
- "Use the driver over HTTP by default. The `neon()` function sends each query as an HTTP fetch request, which is the fastest option for single queries and for multiple queries in one non-interactive transaction." Switch to WebSockets (`Pool`/`Client`) only for interactive transactions, sessions, or `pg` compatibility. — [Neon: Neon serverless driver](https://neon.tech/docs/serverless/serverless-driver)
- Neon's troubleshooting section states: if you only need one-shot queries or non-interactive transactions, use the HTTP `neon()` function "instead, which doesn't need WebSockets." — [Neon: Neon serverless driver](https://neon.tech/docs/serverless/serverless-driver)
- "In edge runtimes such as Cloudflare Workers and the Vercel Edge runtime, WebSocket connections can't outlive a single request. That means `Pool` or `Client` objects must be connected, used and closed within a single request handler. Don't create them outside a request handler; don't create them in one handler and try to reuse them in another; and to avoid exhausting available connections, don't forget to close them." — [Neon: Neon serverless driver](https://neon.tech/docs/serverless/serverless-driver); [Neon: Choosing your connection method](https://neon.tech/docs/connect/choose-connection)
- HTTP uses `fetch` (~3 round trips vs ~8 for TCP) and supports non-interactive transactions; WebSocket maintains a connection within a request, supports interactive transactions and is `node-postgres` API-compatible. — [Neon: Choosing your connection method](https://neon.tech/docs/connect/choose-connection)
- For runtimes without a built-in `WebSocket` (named example: Node.js 21 and earlier), supply `neonConfig.webSocketConstructor = ws`; Node.js 22+ has a built-in WebSocket. — [Neon: Neon serverless driver](https://neon.tech/docs/serverless/serverless-driver)
- Workers expose native `WebSocket` and `WebSocketPair` APIs in the runtime; `WebSocketPair` is documented for *accepting* server-side connections, while `new WebSocket(url)` / upgrades are used for outbound connections. Outbound WebSocket connections count toward the six simultaneous-connection limit. — [Cloudflare: WebSockets runtime API](https://developers.cloudflare.com/workers/runtime-apis/websockets/); [Cloudflare: Workers Limits](https://developers.cloudflare.com/workers/platform/limits/)
- Cloudflare's Hyperdrive driver examples require `nodejs_compat` for compatibility dates before `2026-08-04`; for dates on/after that, `nodejs_compat` and `nodejs_compat_v2` are enabled by default. — [Cloudflare: Connect to PostgreSQL](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/)

### Inferences
- The existing `neon(connectionString)` + `drizzle-orm/neon-http` stack uses only standard `fetch` and therefore needs no WebSocket binding, no `ws` polyfill, and no TCP socket permission; the official docs do not state that HTTP mode requires `nodejs_compat`. (The Workers guide's HTTP-capable serverless driver example omits that flag.)
- `WebSocketPair` is not documented as a Drizzle/Neon requirement; it is a Workers API for accepting client connections. Neon's WebSocket mode needs a `WebSocket` *constructor*, which Workers provide natively, so `ws`/`bufferutil` (documented for Node.js) should not be necessary on Workers — but see the gap below.

### Gaps
- No official page explicitly says in one sentence: "`neon()` HTTP mode on Workers requires no `nodejs_compat` and no WebSocket binding." The conclusion is assembled from the driver docs (fetch-only, no WebSockets needed) plus the Workers guide example.
- No official Neon page explicitly certifies `drizzle-orm/neon-serverless` + Workers without a polyfill; the `ws` requirement is documented only for Node.js environments, and the Worker-specific rule is "create/use/close in one request".
- The Neon Workers guide's serverless example uses `Client` (WebSocket) rather than `neon()` HTTP; there is no Cloudflare-specific official end-to-end example for the HTTP adapter specifically.

## Key Question 2 — What is Hyperdrive, what does it require, and can it be evaluated without changing drivers?

### Takeaway
Hyperdrive is Cloudflare's TCP-based connection pooling/edge connection setup/query cache service for regional databases (Neon included). It is available on the Free plan but is coupled to native TCP Postgres drivers (`pg`, `postgres.js`) and a Hyperdrive binding; using it with this stack would require migrating off `@neondatabase/serverless` / `drizzle-orm/neon-http`. Neon's own guide says to use native drivers and a **direct** (pooling off) Neon connection string with Hyperdrive.

### Cited Findings
- Hyperdrive "accelerates queries you make to existing databases" from Workers, supports any Postgres/MySQL database including Neon, and works with existing drivers/ORMs by supplying a connection string from a binding. — [Cloudflare: Hyperdrive overview](https://developers.cloudflare.com/hyperdrive/)
- Mechanism: (1) connection setup performed near the Worker at the edge, (2) a pool of origin connections near the database (transaction pooling mode; connection returned to pool after each transaction), (3) caching of non-mutating read query results for configured `max_age`. — [Cloudflare: How Hyperdrive works](https://developers.cloudflare.com/hyperdrive/concepts/how-hyperdrive-works/)
- Hyperdrive uses Workers TCP socket support. Supported Postgres drivers/minimum versions: `pg` 8.16.3 (recommended), `postgres.js` 3.4.5, Drizzle 0.26.2+ (via `pg`), Kysely 0.26.3+, rust-postgres 0.19.8. Node.js compatibility is required for database drivers (default on for compatibility dates >= 2026-08-04; otherwise set `nodejs_compat`). Do not use `prepare: false` with Postgres.js. — [Cloudflare: Connect to PostgreSQL](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/)
- Neon is a supported provider. The Neon guide for Hyperdrive: create a dedicated role, toggle **Connection pooling off** (Hyperdrive manages pooling), copy the direct string, create a config via `npx wrangler hyperdrive create ...`, use `pg`, add `nodejs_compat` and `localConnectionString` to `wrangler.jsonc`. — [Neon: Use Neon with Cloudflare Workers](https://neon.tech/docs/guides/cloudflare-workers)
- Example binding: `hyperdrive: [{ binding: "HYPERDRIVE", id: "<id>", localConnectionString: "postgresql://...@...?sslmode=require&channel_binding=require" }]`; keep `sslmode=require` or local connections fail. — [Neon: Use Neon with Cloudflare Workers](https://neon.tech/docs/guides/cloudflare-workers)
- "When using Hyperdrive with Neon, always use native Postgres drivers like node-postgres (pg) or Postgres.js instead of the Neon serverless driver." — [Neon: Use Neon with Cloudflare Workers](https://neon.tech/docs/guides/cloudflare-workers)
- Neon's connection-method guide maps "Cloudflare + Hyperdrive" to `pg` with Hyperdrive, and "Cloudflare Workers" (without Hyperdrive) to `@neondatabase/serverless`. — [Neon: Choosing your connection method](https://neon.tech/docs/connect/choose-connection)
- Free-plan pricing: Hyperdrive included in Free and Paid; 100,000 database queries/day on Free (any SELECT/INSERT/UPDATE/DELETE/DDL counts, cached or not), reset 00:00 UTC; exceeding a limit makes further operations of that type fail. No egress charge; no extra charge for pooling/caching. — [Cloudflare: Hyperdrive pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/)
- Free-plan limits: 10 configurations/account; ~20 origin connections per config; 15s initial connection timeout; 10min idle timeout; 60s max statement duration; 50MB cached response cap. — [Cloudflare: Hyperdrive limits](https://developers.cloudflare.com/hyperdrive/platform/limits/)
- Hyperdrive does not invalidate cached reads on writes; use a second cache-disabled binding for reads needing read-after-write consistency. — [Cloudflare: Hyperdrive FAQ](https://developers.cloudflare.com/hyperdrive/reference/faq/); [Cloudflare: How Hyperdrive works](https://developers.cloudflare.com/hyperdrive/concepts/how-hyperdrive-works/)

### Inferences
- Hyperdrive cannot be evaluated with the current driver unchanged: it hands the Worker a TCP connection string for native drivers, while `drizzle-orm/neon-http` calls `neon()`'s `fetch` interface. Evaluating it would add a driver/adapter (e.g. `pg` + `drizzle-orm/node-postgres`), a binding, and probably a second Neon role/connection string. No official doc describes Hyperdrive being used from `neon-http`.
- Neon's pooled `-pooler` string is the right choice for the current HTTP serverless-driver path per the Workers guide; it is explicitly the *wrong* input for Hyperdrive, where Neon says to use the direct string with pooling off to avoid double pooling.
- Hyperdrive's read cache could serve stale booking/seat data unless reads that must be fresh use a cache-disabled binding; this is a new concern introduced only if Hyperdrive is adopted.

### Gaps
- No official source states whether a Hyperdrive connection string could be passed to `@neondatabase/serverless` (it is documented only for native drivers); treat that combination as unsupported/unverified.
- No official cost comparison between Neon HTTP `fetch` calls and Hyperdrive queries on Free beyond the published quotas above.
- No official statement on whether Hyperdrive's Free 100,000 queries/day quota is shared per account or per configuration (page says "100,000 / day" and limits reset daily at 00:00 UTC).

## Key Question 3 — Drizzle compatibility: `neon-http`, `db.batch()`, interactive transactions, and `neon-serverless` requirements

### Takeaway
`drizzle-orm/neon-http` is the official Drizzle adapter for Neon over HTTP and is the right adapter for Workers without WebSockets. In the installed `drizzle-orm@0.45.4`, `db.batch([...])` is implemented by calling Neon's non-interactive `client.transaction(...)` — one server-side transaction submitted through the HTTP driver — while `db.transaction()` in that adapter deliberately throws. `drizzle-orm/neon-serverless` is the WebSocket adapter; interactive transactions live there, and Node.js environments need `ws`/`bufferutil`.

### Cited Findings
- Drizzle documents native Neon support via `neon-http` and `neon-serverless` (both built on the Neon serverless driver): HTTP is faster for single, non-interactive transactions; WebSocket (`neon-serverless`) provides session/interactive transaction support and a `pg` drop-in. — [Drizzle: Drizzle <> Neon Postgres](https://orm.drizzle.team/docs/connect-neon)
- Drizzle's Neon page links to a Drizzle + Neon + Cloudflare Worker example. — [Drizzle: Drizzle <> Neon Postgres](https://orm.drizzle.team/docs/connect-neon)
- Drizzle's general transactions docs describe `db.transaction(async tx => ...)` with rollback, savepoints/nested transactions, return values, and isolation config; these are the interactive-transaction APIs. — [Drizzle: Transactions](https://orm.drizzle.team/docs/transactions)
- Drizzle's neon-serverless setup docs say environments where the global `WebSocket` is undefined (example: Node.js) must add `ws` and `bufferutil` and pass `ws` into the Drizzle config. — [Drizzle: Drizzle <> Neon Postgres](https://orm.drizzle.team/docs/connect-neon)
- Pinned package source (`drizzle-orm@0.45.4`, `neon-http/session.js`): `NeonHttpSession.batch(queries)` builds all statements, then runs `await this.client.transaction(builtQueries, queryConfig)`; both `NeonHttpSession.transaction()` and `NeonTransaction.transaction()` throw `new Error("No transactions support in neon-http driver")`. — [drizzle-orm@0.45.4 neon-http/session.js on jsDelivr (npm package source)](https://cdn.jsdelivr.net/npm/drizzle-orm@0.45.4/neon-http/session.js)
- Neon's docs state `sql.transaction([...])` runs multiple queries "in a single, non-interactive transaction"; Neon's Node guide adds that those queries "can't use each other's results". — [Neon: Neon serverless driver](https://neon.tech/docs/serverless/serverless-driver); [Neon: Connect a Node.js application to Neon](https://neon.tech/docs/guides/node)
- Current Drizzle docs are written for the v1 line (e.g. `drizzle-orm/postgres/neon-http`, `pipeline`, `parallel`, `bulkInsert`); their "HTTP connections" note says `batch` runs queries in a transaction. Those v1 import paths/features should not be assumed for installed `^0.45.4`. — [Drizzle: Batch API](https://orm.drizzle.team/docs/batch-api)

### Inferences
- On this stack, atomic multi-statement writes must be expressed as `db.batch([...])` (or raw `sql.transaction([...])`), not interactive `db.transaction()`. That maps to Neon's non-interactive HTTP transaction and preserves all-or-nothing semantics.
- All values used by a batch must be computable before the batch starts; a later statement cannot read an earlier statement's returned value inside that same batch, because Neon HTTP transactions are non-interactive.
- Switching to `neon-serverless` would be required for genuine interactive transactions on Workers, at the cost of WebSocket lifecycle management inside the request handler.

### Gaps
- No official Neon or Drizzle page explicitly states the exact number of HTTP requests generated by `sql.transaction([...])`/`db.batch()` (one vs. several). The package source proves a single `client.transaction(builtQueries, ...)` call and Neon calls it one non-interactive transaction; a Drizzle GitHub issue comment (community, non-authoritative) claims it is sent in one HTTP request — [Drizzle issue #3828](https://github.com/drizzle-team/drizzle-orm/issues/3828). Treat "exactly one Worker subrequest" as unverified by authoritative docs.
- No authoritative source checked describes `WebSocketPair` as a Drizzle/Neon requirement (it is a Workers server-side WebSocket API, not an outbound-driver dependency).
- No official compatibility matrix for `drizzle-orm@0.45.4` + Workers beyond the pinned package source and the current (v1) docs.

## Key Question 4 — Preserving Postgres invariants on Workers (constraints, trigger with `FOR SHARE`, idempotency, no app holds)

### Takeaway
These invariants are enforced inside PostgreSQL and are not weakened by changing the Worker's transport: unique/exclusion constraints, a `FOR SHARE` trigger, and unique idempotency keys behave the same whether the query arrives over HTTP or TCP. The Worker-specific differences are latency, request/subrequest ceilings, and (only if Hyperdrive is adopted) transaction pooling/read caching semantics.

### Cited Findings
- Neon and Drizzle both keep PostgreSQL as the source of truth: queries are sent to Postgres and results returned; HTTP and WebSocket are transports, not alternative consistency models. — [Neon: Neon serverless driver](https://neon.tech/docs/serverless/serverless-driver); [Drizzle: Transactions](https://orm.drizzle.team/docs/transactions)
- Drizzle's batch API documents all-or-nothing behavior: statements run in one transaction and roll back on failure (example: a unique-constraint violation rolls back the companion update). — [Drizzle: Batch API](https://orm.drizzle.team/docs/batch-api) (v1 docs; semantics consistent with the pinned 0.45.4 source cited in Q3)
- Hyperdrive operates in transaction pooling mode: a client holds one origin connection for the duration of a transaction, `SET` statements work within a transaction/query and are reset on return, transaction-level advisory locks are supported, but **session-level** advisory locks are not; a single Worker invocation may use multiple pooled connections. — [Cloudflare: How Hyperdrive works](https://developers.cloudflare.com/hyperdrive/concepts/how-hyperdrive-works/)
- Hyperdrive does not invalidate cached reads on writes; reads that must be fresh (sessions, permissions, read-after-write) need a cache-disabled binding. — [Cloudflare: Hyperdrive FAQ](https://developers.cloudflare.com/hyperdrive/reference/faq/)
- Local repo context (not an external source): booking confirmations use `db.batch([...])` in `apps/api/src/features/bookings/confirmation.ts`; the showtime-booking status trigger uses `FOR SHARE` and the overlap guard uses a partial exclusion constraint in `apps/api/drizzle/0012_showtime_booking_status.sql` and `apps/api/drizzle/0006_showtime_no_overlap.sql`; idempotency-key uniqueness is in `apps/api/drizzle/0008_clear_puff_adder.sql`.

### Inferences
- No Worker-specific reason was found that would stop Postgres-enforced uniqueness, exclusion constraints, row locks taken inside a transaction, or trigger-based cancellation from working. The current HTTP design keeps those guarantees because `db.batch()` submits one server-side transaction.
- The relevant differences are: (a) no interactive transaction means claim + insert + idempotency bookkeeping must be expressible as a non-interactive batch; (b) latency per statement/round trip affects how long locks are held; (c) if Hyperdrive is later adopted, avoid session-level state/advisory locks and use a cache-disabled binding for any freshness-sensitive seat/idempotency read.
- No official source recommends replacing these database invariants with Durable Objects, KV, or app-level holds for this stack; keeping Postgres authoritative is consistent with both vendors' docs.

### Gaps
- No official doc specifically analyzes an exclusion constraint or a `FOR SHARE` trigger under Hyperdrive transaction pooling. The conclusion is based on Postgres semantics plus Hyperdrive's transaction-level pooling documentation.
- No official quantitative latency SLA for Neon HTTP vs Hyperdrive on this workload; avoid promising specific latency numbers.

## Key Question 5 — Connection/latency behavior, N+1, subrequest limits, cold starts, booking-confirmation risk

### Takeaway
On Workers, every Neon HTTP query is a `fetch` subrequest, and the Free plan allows 50 subrequests per request. A booking confirmation that uses `db.batch()` stays well within that ceiling; an N+1 pattern could exhaust it. Waiting on network I/O does not count against the 10 ms Free CPU limit, but bundle/global-scope initialization must stay under the 1-second startup limit. Hyperdrive trades per-query `fetch` calls for TCP queries through a pool, with its own 100,000 queries/day Free quota.

### Cited Findings
- Neon HTTP: `neon()` sends **each query as an HTTP fetch request**; multiple queries in a non-interactive transaction are supported via `sql.transaction(...)`. — [Neon: Neon serverless driver](https://neon.tech/docs/serverless/serverless-driver)
- HTTP uses ~3 round trips vs ~8 for TCP and is fastest for single queries; WebSocket has higher setup cost but lower per-query cost after connection open; HTTP excels at parallel queries, WebSocket at reuse. — [Neon: Choosing your connection method](https://neon.tech/docs/connect/choose-connection); [Neon: Benchmarking latency in Neon's serverless Postgres](https://neon.tech/docs/guides/benchmarking-latency)
- A subrequest is any request made with the Fetch API (or to Cloudflare services). Free: 50 subrequests per invocation, 10,000 on Paid; each redirect counts; no set time limit per subrequest. — [Cloudflare: Workers Limits](https://developers.cloudflare.com/workers/platform/limits/)
- Free: 6 simultaneous outgoing connections waiting for response headers, including `fetch()`, TCP socket `connect()`, and outbound WebSockets; once headers arrive the connection no longer counts. — [Cloudflare: Workers Limits](https://developers.cloudflare.com/workers/platform/limits/)
- Free: 100,000 requests/day (reset 00:00 UTC), 10 ms CPU time per HTTP request; network waiting does not count toward CPU; 128 MB memory; 1-second Worker startup/global-scope limit. — [Cloudflare: Workers Limits](https://developers.cloudflare.com/workers/platform/limits/)
- Hyperdrive: multiple sequential queries per request benefit from `placement` (20–30 ms distant vs 1–3 ms nearby per query); one-query requests see little end-to-end benefit. — [Cloudflare: How Hyperdrive works](https://developers.cloudflare.com/hyperdrive/concepts/how-hyperdrive-works/); [Cloudflare: Hyperdrive FAQ](https://developers.cloudflare.com/hyperdrive/reference/faq/)
- Hyperdrive Free: 100,000 queries/day, cached queries counted the same as uncached; resets daily at 00:00 UTC. — [Cloudflare: Hyperdrive pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/)
- Neon serverless driver docs recommend implementing retry logic for transient HTTP connection drops. — [Neon: Neon serverless driver](https://neon.tech/docs/serverless/serverless-driver)

### Inferences
- `db.batch()` is the principal defense against both N+1 latency and subrequest-limit risk: it is one driver call (one non-interactive transaction) rather than one `fetch` per statement. Local confirmation code already uses `db.batch()` (`apps/api/src/features/bookings/confirmation.ts`).
- Confirming a booking with a handful of queries plus auth/config fetches is far below 50 subrequests; only per-seat/per-row query loops would risk the Free ceiling. The six-connection limit is only about connections waiting for headers, so parallel `fetch`es beyond six are queued rather than instantly failing.
- Cold starts are bounded by the 1-second startup rule; avoid top-level DB initialization/expensive Drizzle schema work in global scope. Keep Neon client creation inside the handler if needed.
- Hyperdrive's per-query TCP model makes query count (and placement) more latency-sensitive than a single HTTP batch; adopting it would not automatically reduce total round trips for a multi-statement booking write.

### Gaps
- No official statement quantifies whether Neon HTTP `fetch` calls are billed as "subrequests" versus ordinary external fetches; the Cloudflare subrequest definition ("any request using Fetch API") makes this appear to apply, but it is an inference.
- No authoritative source was found giving a measured cold-start latency for `@neondatabase/serverless` on Workers or a per-request subrequest count for `db.batch()`.
- Neon docs note retry logic is advisable but do not prescribe a specific retry policy for non-idempotent booking writes with idempotency keys.

## Key Question 6 — Secrets/config: keeping `DATABASE_URL` server-side, Wrangler secrets vs `.dev.vars`, and the `apps/web` DB-code rule

### Takeaway
Cloudflare treats secrets as Worker-side encrypted bindings: set `DATABASE_URL` with `npx wrangler secret put DATABASE_URL` for deployed Workers and put it in `.dev.vars` (git-ignored) for local `wrangler dev`; never put it in plaintext `vars` in `wrangler.jsonc`. That maps cleanly to the existing rule that `apps/web` never imports DB code: only the API Worker reads `env.DATABASE_URL`.

### Cited Findings
- Cloudflare docs: "Do not use `vars` to store sensitive information in your Worker's Wrangler configuration file. Use secrets instead." Local secrets go in `.dev.vars` or `.env` next to the Wrangler config; add `.dev.vars*` / `.env*` to `.gitignore`. — [Cloudflare: Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
- Deployed secrets: `npx wrangler secret put <KEY>` (or `wrangler versions secret put` for gradual deployments); values are hidden in Wrangler/dashboard and read via `env` in the Worker; declared names can be validated with `secrets.required`. — [Cloudflare: Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
- The Neon Workers guide uses exactly this pattern for the serverless driver: `.dev.vars` containing `DATABASE_URL=...` locally, and `npx wrangler secret put DATABASE_URL` (paste the pooled connection string) for deployment. — [Neon: Use Neon with Cloudflare Workers](https://neon.tech/docs/guides/cloudflare-workers)
- For Hyperdrive, the connection details live in a binding (`env.HYPERDRIVE.connectionString`); the Neon guide says the secrets step can be skipped in that setup. — [Neon: Use Neon with Cloudflare Workers](https://neon.tech/docs/guides/cloudflare-workers)
- Neon's Node guide warns to keep the connection string on the server because it contains credentials and never to include it in browser code. — [Neon: Connect a Node.js application to Neon](https://neon.tech/docs/guides/node)

### Inferences
- Put `DATABASE_URL` only on the API Worker (Wrangler secret in production, `.dev.vars` locally), keep it out of Vite/web build variables, and continue to forbid DB imports from `apps/web`; a static web bundle has no access to Worker bindings. Cloudflare secrets are read from `env` inside the Worker, not from client bundles.
- Hyperdrive's `localConnectionString` field is part of `wrangler.jsonc` in the official examples; if adopted, care is needed to avoid committing real credentials in that field, since Cloudflare's general secret guidance says not to store sensitive values in config files.

### Gaps
- No official doc found that specifically addresses a Vite/React build whose API Worker and web assets live in one project; the "apps/web never imports DB code" rule is a project rule, not a Cloudflare-documented feature.
- No official guidance found on storing Hyperdrive `localConnectionString` outside git while keeping `wrangler dev` functional (the examples place it directly in `wrangler.jsonc`).
