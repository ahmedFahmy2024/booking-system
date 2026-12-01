# Cloudflare Free Tier — operations reference

> **Status: research only (B8.0), verified 2026-12-01.** No service is provisioned, no Cron Trigger is configured, and no alert is live. This document describes what the official documentation permits and what must be verified before any operational claim is made. See [`CLOUDFLARE.md`](CLOUDFLARE.md) for the source index and [`CLOUDFLARE-COMPATIBILITY.md`](CLOUDFLARE-COMPATIBILITY.md#9-required-verification-gates) for the unrun gates G1–G8.

## 1. Free Tier service and cost matrix

All prices and quotas below were checked on **2026-12-01** and apply to the **Free plan** unless marked otherwise. They are ceilings, not targets.

| Service | Included on Free | Beyond Free | Cost if we stay Free | Source |
| --- | --- | --- | --- | --- |
| Workers requests | 100,000/day, reset 00:00 UTC | Paid from $5/month; 10M/month included then $0.30/M | $0 | [O1] [O2] |
| Workers CPU | 10 ms per HTTP and Cron invocation | Paid: up to 5 min via `cpu_ms` | $0, but a hard correctness risk (gate G3) | [O1] [O2] |
| Workers memory / subrequests / connections | 128 MB per isolate; 50 subrequests; 6 waiting connections per invocation | Paid: 10,000 subrequests | $0 | [O1] |
| Static Assets | Requests and storage free/unlimited; 20,000 files/version, 25 MiB/file | Paid: 100,000 files/version | $0 | [O1] [O3] |
| `*.workers.dev` | Included; no custom domain needed | — | $0 | [O4] |
| Hyperdrive | 100,000 queries/day, 10 configs, ~20 origin connections each | Unlimited on Paid | $0 | [O5] [O6] |
| Neon Postgres | External provider; separate account limits | Provider pricing applies | Subject to Neon's own plan | [O7] |
| Neon HTTP driver (`@neondatabase/serverless`) | Uses normal Worker `fetch` subrequests | — | $0 from Cloudflare | [O7] [O1] |
| Cron Triggers | 5 per account; 10 ms CPU; 15 min wall time | Paid: up to 1,000 | $0 | [O1] [O8] |
| Queues | 10,000 operations/day, 24 h retention | $0.40/M operations, $0.10/queue/month above 10k | $0 if not used; Cron is preferred | [O9] [O10] |
| Workers Logs (Observability) | 0.5 GB/day ingestion, 7-day retention from 2026-12-01; extra ingestion not available | Higher allowances on Paid | $0 | [O11] |
| Logpush | Not available | Paid only | Not usable | [O12] |
| Resend | 100 emails/day, 3,000/month; 10 requests/second | Provider pricing | $0, but a hard daily ceiling | [O13] |
| Resend sender domain | `onboarding@resend.dev` → account owner only | A verified domain you own is required for other recipients | $0 Cloudflare; domain owner action needed | [O14] [O15] |

**Total planned Cloudflare spend: $0.** The constraints forbid Workers Paid, Containers, Render/Railway/VPS, and a mandatory paid custom domain. Any proposal that needs `cpu_ms`, Logpush, or an upgrade at quota is a maintainer decision, not an operational default.

## 2. Quota exhaustion behavior

| Condition | Observed behavior from docs | Operational response |
| --- | --- | --- |
| 100,000 requests/day exceeded | Error 1027; route is fail-open (bypasses Worker) or fail-closed (1027 page) until 00:00 UTC. No automatic upgrade. [O1] [O16] | With `workers.dev` and no origin, fail-closed means outage. Build an external threshold check; do not rely on an official free-quota alert — published alerts are billing/spend alerts. [O17] |
| CPU or memory exhausted | Error 1102; outcome `exceededCpu` / `exceededMemory`; dashboard Metrics → Errors → Invocation Statuses. [O1] | Treat as a booking-availability incident. Check auth hashing (gate G3) and N+1 database patterns first. |
| Worker startup over 1 s | Error 10021. [O1] | Move heavy schema/client initialization out of module scope. |
| Hyperdrive query cap exceeded | Further operations of that type fail until reset. [O5] | Only relevant if Hyperdrive is adopted later; currently not used. |
| Queues cap exceeded | Error 10253. [O10] | Only relevant if Queues is adopted later; Cron is the primary drain. |
| Logs ingestion exceeded | Ingestion stops until 00:00 UTC; existing data stays queryable for 7 days. [O11] | Keep structured logs small; never log credentials, bodies, or headers. |
| Resend 100/day or 10 req/s exceeded | Provider 429; treat as a mail failure, not a booking failure. [O13] | Outbox row stays pending for the next drain tick; staff see truthful delivery status. |

## 3. Monitoring with what Free actually provides

- Workers Logs are enabled by default for new Workers; enable explicitly in configuration, sample at 1 for a small demo, and emit **structured** logs (`console.log({ bookingId, outcome })`) so fields are queryable. [O11] [O18]
- Tail live logs with `wrangler tail` or, with Workers Logs on, `cf observability tail --worker <name>`. [O11]
- Watch invocation statuses `exceededCpu`/`exceededMemory` and error codes 1102/1027. [O1] [O16]
- Cron Events retain the 100 most recent scheduled invocations; Workers Logs retain longer. Cron propagation of a changed schedule can take up to 15 minutes, and scheduled invocations can be missed during that window. [O8]
- Issues can group uncaught exceptions and 5xx responses (Wrangler ≥ 4.134.0 for config), but webhook automations were not confirmed as Free-available. [O11]
- **Never log:** `Cookie`/`Set-Cookie`, guest-link credentials (`gl_`), invitation/reset URLs, webhook raw bodies, recipient addresses, or full request bodies. Cloudflare log data is capped at 256 KB per request; Better Auth 1.7.27 scrubs stale `Set-Cookie` headers, but our handlers must not add credentials back. [O1] [O19]

There is no official Free alert for approaching the daily request quota. A practical check is a periodic review of dashboard request counts and Workers Logs, recorded in the evidence folder; this is a **manual** control, not a platform guarantee.

## 4. Scheduled work: Cron before Queues

### Primary: one Cron Trigger draining the Postgres outbox

- One schedule such as `*/5 * * * *` or `0 * * * *`, UTC only; no public route is needed. [O8]
- The job polls `mail_messages` with the existing atomic claim (`FOR UPDATE SKIP LOCKED`), processes a **small** idempotent batch, and leaves failed rows for the next tick. The durable row — not the in-flight promise — is the source of truth. [O20]
- Cron invocations have only 10 ms CPU on Free; network waiting is not CPU, but parsing or crypto work is. Measure batch size in gate G6; do not assume a number. [O1]
- Retry and overlap semantics are **not documented** in current Cron pages. The handler must be idempotent using `delivery_key`, and must tolerate a second invocation starting before the first finishes. [O8]
- Do not use `ctx.waitUntil()` on a booking request as the delivery mechanism: it allows up to 30 s wall time, does not extend the CPU budget, and is explicitly not a durability guarantee. [O21]

### Secondary: Cloudflare Queues (not in the first release)

- Queues are on Free since 2026-02-04: 10,000 operations/day, 24-hour non-configurable retention, retries, DLQ, and same-Worker producer/consumer. [O22] [O9] [O10]
- A message takes about three operations (write, read, delete) — roughly 3,300 messages/day before retries. [O9]
- Queues do **not** replace the Postgres outbox; messages are transient. Adopt only if a measured gate shows Cron cannot meet retry/backpressure needs. [O10]
- If a cron must call another Worker, use a Service Binding; same-zone global `fetch()` fails without a custom domain, and Cloudflare Access identity does not propagate through a binding. [O23]

## 5. Incident response outlines (proposed, untested)

| Symptom | First checks | Recovery posture |
| --- | --- | --- |
| Bookings return 1102 / `exceededCpu` | Auth CPU gate G3; N+1 Neon queries; large top-level schemas | No data rollback. Fix code, redeploy a new version; do not lower password cost. |
| Site shows 1027 | Daily request count, route fail mode, UTC reset time | Wait for reset or reduce load. Do not upgrade to Paid without maintainer approval. |
| Seat claims conflict unexpectedly | `verify:booking-live` invariants, idempotency replay, database constraints | Postgres remains authoritative; never add temporary holds or manual seat releases. |
| Mail row stuck `failed` | Resend 429/quota, `delivery_key` reuse, provider error classification | Retry the outbox; a mail failure never changes booking state or claims. |
| Webhook not stamping `delivered_at` | `RESEND_WEBHOOK_SECRET` present, raw body used, provider message id | Fail closed; replay is safe because the stamp is idempotent. |
| Bad release deployed | Version id, Workers Logs, asset manifest compatibility | Rollback to a known-good version (new 100% deployment). Data and bindings are **not** rolled back; migrations stay forward-only. [O24] |
| Guest-link key rotated | Existing links invalid | Documented recovery: clear the three guest-link columns and have staff resend. Applies equally on Cloudflare. |

## 6. Backup, restore, and retention boundary

- Cloudflare does **not** become the database. Neon remains the source of truth; migrations, backups, and restore stay on the Neon side and are rehearsed in staging. Worker versions do not capture database state. [O24]
- A Worker rollback can restore code but not data. Any schema change from a bad release must be handled with a forward migration. [O24]
- The D7 90-day guest-contact retention default still needs the venue owner's production confirmation. No deletion job was added in B8.0. Contact data must be removed after the retention window while non-contact booking history and audit records remain.
- Historical verification evidence under `.booking-work/evidence/` is not touched by B8.0 and remains the record of B0–B7 acceptance.

## 7. Demo vs production readiness

A Free `*.workers.dev` deployment can demonstrate the full journey, but it is **not** production-ready:

- `workers.dev` is described by Cloudflare as a Free website for personal/hobby projects, not business-critical work. [O4]
- Resend's test sender can only email the account owner. [O14]
- Workers Logs on Free lose ingestion after 0.5 GB/day and retain data for only 7 days; Logpush is unavailable. [O11] [O12]
- There is no free quota alert, no paid custom domain, and no verified production sender or production Neon database provisioned by B8.0.
- B8.2/B8.3 release verification remains unstarted. No check in this document is complete.

## 8. Source conflicts and unresolved questions

| Question / conflict | Status |
| --- | --- |
| Are gradual/percentage deployments available on Free? | No plan restriction documented; verify in dashboard. [O24] |
| Do Cron invocations share the 100,000/day request allowance? | Not stated in Cron docs. [O1] [O8] |
| Cron retry and overlap semantics | Not authoritatively documented; assume neither and stay idempotent. [O8] |
| DLQ retention on Free: 24 h vs an older 4-day page | Use current Free 24 h; record as unresolved. [O10] |
| Observability pricing grandfathering from 2026-12-01 | Not confirmed beyond the stated effective date. [O11] |
| Whether a Resend 429 leaves a `processing` row until the 10-minute stale-claim recovery | Existing behavior; verify in gate G5/G6. |
| Resend rate limit under concurrent staff resends | Provider 10 req/s; throttle the drain. [O13] |

## 9. Official sources

All accessed **2026-12-01**.

- **[O1]** Workers limits — <https://developers.cloudflare.com/workers/platform/limits/>
- **[O2]** Workers pricing — <https://developers.cloudflare.com/workers/platform/pricing/>
- **[O3]** Static Assets billing and limitations — <https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/>
- **[O4]** `workers.dev` — <https://developers.cloudflare.com/workers/configuration/routing/workers-dev/>
- **[O5]** Hyperdrive pricing — <https://developers.cloudflare.com/hyperdrive/platform/pricing/>
- **[O6]** Hyperdrive limits — <https://developers.cloudflare.com/hyperdrive/platform/limits>
- **[O7]** Neon + Cloudflare Workers — <https://neon.tech/docs/guides/cloudflare-workers>
- **[O8]** Cron Triggers — <https://developers.cloudflare.com/workers/configuration/cron-triggers/>
- **[O9]** Queues pricing — <https://developers.cloudflare.com/queues/platform/pricing/>
- **[O10]** Queues limits — <https://developers.cloudflare.com/queues/platform/limits/>
- **[O11]** Workers Logs — <https://developers.cloudflare.com/workers/observability/logs/workers-logs/>
- **[O12]** Workers Logpush — <https://developers.cloudflare.com/workers/observability/logs/logpush/>
- **[O13]** Resend usage limits — <https://resend.com/docs/api-reference/rate-limit>
- **[O14]** Resend verified domains — <https://resend.com/docs/dashboard/domains/introduction>
- **[O15]** Resend `resend.dev` 403 — <https://resend.com/docs/knowledge-base/403-error-resend-dev-domain>
- **[O16]** Workers errors — <https://developers.cloudflare.com/workers/observability/errors>
- **[O17]** Spending limits and alerts — <https://developers.cloudflare.com/billing/manage/spend-management/>
- **[O18]** Observability query language — <https://developers.cloudflare.com/changelog/post/2026-02-24-observability-query-language>
- **[O19]** Better Auth cookies — <https://better-auth.com/docs/concepts/cookies>
- **[O20]** Hyperdrive how it works — <https://developers.cloudflare.com/hyperdrive/concepts/how-hyperdrive-works/>
- **[O21]** `ctx.waitUntil()` — <https://developers.cloudflare.com/workers/runtime-apis/context/#waituntil>
- **[O22]** Queues on Free changelog (2026-02-04) — <https://developers.cloudflare.com/changelog/post/2026-02-04-queues-free-plan/>
- **[O23]** Service bindings — <https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/>
- **[O24]** Versions and deployments — <https://developers.cloudflare.com/workers/versions-and-deployments/>
