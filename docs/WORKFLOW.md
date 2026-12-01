# Booking system development workflow

## Before implementation

1. Write each acceptance criterion as **starting state → user action or HTTP request → expected result → evidence**. Include the relevant failure or retry case and list the boundaries the change must preserve. Add one criterion that requires durable evidence under `.booking-work/evidence/<task>/`, or states explicitly why no browser/live-database check applies; a passing command in the console is not evidence. Put the criteria in the task or the working PR draft before editing.
2. For a bug, record the failing observation and reproduce it where practical. For performance work, record the exact measurement command, fixture, baseline, and numeric target. Repeat the measurement under the same conditions after the change.
3. Identify the affected paths in the [verification map](../.agents/skills/verify-booking-system/features/README.md). For example, if the first booking POST returns 503, the form keeps its values and the list stays unchanged. A successful retry appears after reload and a fresh API read returns exactly one matching row. The Playwright trace proves the sequence.
4. For a decision that is expensive to reverse, such as changing staff authentication or where seat claims are stored, use independent research to compare options against the approved booking rules. Summarize the evidence, trade-offs, and recommendation in the task. If the recommendation changes an [approved decision](build-plan.md#approved-implementation-decisions), bring it to the maintainer before implementation.

## Implement and verify

1. Make the smallest change that satisfies the criteria. For a recurring problem, identify its cause and encode the invariant at the layer that owns it. Re-run the failing case to prove the fix. For example, the Playwright config requires the isolated database and starts dedicated servers, so inherited dev settings cannot redirect the booking test.
2. Start with the checks closest to the change. Before handing off application changes, run the corresponding CI command from the repository root. Run both for changes that cross the web/API boundary.

   ```powershell
   npm --prefix apps/web run verify
   npm --prefix apps/api run verify
   ```

   Each command runs lint, typecheck, Vitest, and build. [GitHub Actions](../.github/workflows/ci.yml) uses the same commands. API route tests mock the database boundary.
3. For changes to booking creation, service selection, or list persistence, run the [Playwright booking flow](../.agents/skills/verify-booking-system/SKILL.md). For other visible changes, exercise the affected behavior in the browser and capture the resulting state. Use traces or screenshots where they clarify the result. The same journey is available as a manual `Booking flow — Playwright` CI job (`workflow_dispatch`); it needs the `E2E_DATABASE_URL` secret pointing at a dedicated Neon database named `booking_system_test` and uploads its trace as an artifact. It is not part of the push/PR checks.
4. For a frontend modernization, follow the [web platform audit](WEB-AUDIT.md) before changing the implementation.
5. For React changes, run React Doctor from the repository root before handoff. Compare against the task's base branch, using `origin/main` when targeting main.

   ```powershell
   npm --prefix apps/web run doctor -- --scope changed --base origin/main --include-untracked
   ```

   Use `npm --prefix apps/web run doctor` for a full baseline. Review confirmed findings and report unresolved ones with their rule and file. The Web CI job uses the PR's base commit to report introduced findings in the job log. Findings are advisory and use the same pinned CLI as local verification.

### Parallel implementation

When delegation is authorized, parallelize tasks that have clear ownership and can be verified independently. Agree on shared interfaces and dependencies first. For example, settle the booking response contract before assigning the web and API implementations separately. Give each writing agent a separate Git worktree, a base revision, owned paths, acceptance criteria, and verification commands. Assign one owner to integrate the changes and verify the combined behavior through the normal entry point.

## Review and handoff

- Review the diff against the criteria. For booking writes, schema, or the web/API contract, run [the risk-based review](../.agents/skills/review-booking-change/SKILL.md).
- Before handoff, check that any browser or live-database check produced **durable** files in `.booking-work/evidence/<task>/` and that both the task checkpoint and the progress tracker cite those paths. Replace `<task>` with the task id. Quick check:

  ```powershell
  Get-ChildItem .booking-work/evidence/<task> -File
  Select-String -Path docs/progress-tracker.md, .booking-work/handoffs/<task>.md -Pattern '.booking-work/evidence/<task>'
  ```

  `apps/web/test-results/` is overwritten by the next Playwright run and console output disappears; neither is a handoff artifact. If no browser or live check was applicable, write that reason in the checkpoint instead.
- Use the [PR template](../.github/pull_request_template.md) to capture the visible result, exact commands and outcomes, and any unverified path. Link each material verification result to the CI run or artifact for the checked revision, or give the local test output or trace path and identify the checkout and tested changes. Record the reason for any pending, blocked, or skipped check. Include recovery for stored-data or deployment changes.
- When asked to prepare or monitor a PR, use [the delivery skill](../.agents/skills/deliver-booking-pr/SKILL.md). The maintainer owns the merge.

## B8 research and deployment workflow

B8.0 is complete as a **documentation and research phase only**. It changed no application code, no dependency, no service, and no deployment. The following rules apply to every later B8 phase:

1. **Approval before action.** The proposed Cloudflare D8 decision in [`build-plan.md`](build-plan.md#d8--proposed-cloudflare-free-tier-deployment-awaiting-approval) is not approved. Do not provision, configure, or deploy until the maintainer decides B8.1. Resolve the Resend sender limitation and the auth-CPU escalation path at the same time.
2. **One independently verifiable phase at a time.** Each B8 phase maps to named gates **G1–G8** in [`CLOUDFLARE-COMPATIBILITY.md`](CLOUDFLARE-COMPATIBILITY.md#9-required-verification-gates). Write its acceptance criteria as starting state → action → expected result → evidence before starting, with a failure/retry case and the invariants it must preserve.
3. **Durable evidence is mandatory.** A phase is not complete until its browser/live check produced files under `.booking-work/evidence/b8.<n>/` and both the checkpoint and `docs/progress-tracker.md` cite those paths. `apps/web/test-results/` and console output are not handoff artifacts. If no browser or live check applies, write the reason in the checkpoint.
4. **Keep existing verification first.** Reuse `npm --prefix apps/web run verify`, `npm --prefix apps/api run verify`, the isolated `booking_system_test` rehearsals, and the risk-based review. A Worker-specific check is additive; it never replaces the database invariant checks for atomic claims, idempotency, cutoffs, and the cancellation race.
5. **Cite official sources for platform claims.** Every limit, price, or compatibility statement must carry an official URL and a verification date from [`CLOUDFLARE.md`](CLOUDFLARE.md#official-source-index) or the topic source lists. Record source conflicts and unresolved questions instead of silently choosing one version.
6. **Do not relax booking rules for the platform.** No temporary seat holds, no automatic cancellation, no worker-local state replacing Postgres, and no weaker password hashing to fit the CPU budget. If a Free constraint makes a requirement impossible, stop and escalate.
7. **Demo is not production.** A `*.workers.dev` deployment, the Resend test sender, and 7-day log retention describe a demo. B8.7/B8.8 still require the full release-like journey, staging migration/restore rehearsal, contact-retention sign-off, and explicit maintainer approval.
8. **No new dependency by default; use the installed Cloudflare skills.** Six official Cloudflare skills are installed at project scope — `cloudflare`, `cf-cli`, `frameworks-on-cloudflare`, `workers-best-practices`, `workers-development`, `workers-profiling`. Follow their rule: prefer retrieval over pre-trained knowledge, use `cf` (not Wrangler) because the project has no Cloudflare configuration, and verify commands with `cf cli search`/`--dry-run`. `cf`, the `cf` dev dependency and the Vite plugin are candidates, not installed. Confirm against [`LIBRARIES.md`](LIBRARIES.md#candidate-deployment-tooling-not-installed) and [`SKILLS.md`](SKILLS.md#cloudflare-skills-installed-at-project-scope) before proposing an addition.

## Between sessions

- When work pauses or moves to another chat, save or resume the checkpoint with [the takeover skill](../.agents/skills/takeover-booking-work/SKILL.md).
- After repeated rework, a verification stall, or avoidable user intervention, use [the workflow review](../.agents/skills/review-booking-workflow/SKILL.md) to capture one reusable improvement and how to evaluate it.
