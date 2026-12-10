# How-To Reference: Groups 16–20

Stack-agnostic implementation guidance. Every code/config example is illustrative — adapt syntax to whatever language, framework, or database the project actually uses. The principle, not the syntax, is the point.

---

## 16. Backup, Recovery & Disaster Recovery

### Automated backups: two paths

**Path A — cron-based dump (self-managed DB, any engine).**
1. Write a dump script that runs the engine's native export tool (e.g. a relational DB's `dump` utility, a document store's `export` command) to a timestamped file.
2. Pipe the dump through compression, then encryption (see below), in one step so the plaintext dump never touches disk unencrypted.
3. Schedule it with cron (or the platform's scheduler) at a frequency matching the retention policy's finest grain (usually daily).
4. Upload the resulting file to off-site/object storage immediately after creation — do not leave the only copy on the source host.
5. Have the script exit non-zero and alert (not just log) on any failure step: dump, compress, encrypt, or upload.

Illustrative cron pattern:
```
0 2 * * * /opt/scripts/backup-db.sh >> /var/log/backup.log 2>&1
```

**Path B — managed provider snapshot features.**
Most managed databases (RDS-style, managed Postgres/MySQL, managed document stores) offer automated snapshots natively. Prefer this path when available: it removes the cron/script maintenance burden and usually supports point-in-time recovery out of the box.
1. Enable automated daily snapshots with the provider's retention window set to match policy.
2. Separately enable continuous transaction-log shipping/archiving if the provider supports point-in-time recovery — this is a distinct setting from "snapshot."
3. Confirm snapshots are stored in a different failure domain (different region/availability zone) than the primary — a snapshot in the same data center as the primary doesn't satisfy off-site.
4. Still export a periodic logical dump out of the provider's ecosystem (path A, run less frequently, e.g. weekly) as insurance against provider-account-level failure (billing lockout, account suspension, provider outage affecting snapshot access).

### Full vs. incremental backups — trade-offs

- **Full backup**: complete copy of all data at a point in time. Simple to restore (one file/set, no replay needed). Costly in storage and time as data grows.
- **Incremental backup**: only data changed since the last backup (full or incremental). Cheap and fast to take. Restoring requires replaying the chain (last full + every incremental since), which is slower and has more failure points — a corrupt link in the chain breaks restore from that point forward.
- **Practical default**: weekly full + daily incremental is a reasonable starting policy for small-to-mid systems. Validate the whole chain restores, not just the full.

### Point-in-time recovery (PITR) — the general mechanism

The underlying idea, regardless of database family: the engine keeps a continuous, ordered log of every committed change (not just periodic snapshots). Recovery = restore the last full backup, then replay the change log up to any exact timestamp or transaction.

- Postgres-family: write-ahead log (WAL). Enable WAL archiving, ship WAL segments to storage continuously, restore = base backup + WAL replay to target time.
- MySQL-family: binary log (binlog). Enable binlogging, ship binlogs, restore = full backup + binlog replay to target position/time.
- The pattern generalizes: almost every transactional datastore has an equivalent (oplog, commit log, redo log, etc.). When implementing for a new engine, look for "write-ahead log," "transaction log," "binlog," "oplog," or "change stream" — that's the PITR mechanism to enable and archive.
- Without this enabled, recovery granularity is limited to "as of the last snapshot," which may be 24 hours of data loss — unacceptable for many RPO targets (see below).

### Backup encryption

- Encrypt dumps at rest, always — a stolen backup is a stolen database.
- Encrypt client-side before upload when possible (so the storage provider never sees plaintext), using a key stored in a secrets manager, not alongside the backup.
- If relying on storage-provider server-side encryption only, confirm it uses customer-managed keys, not provider-default keys the provider itself can decrypt without your action.
- Rotate encryption keys per a defined schedule, and keep old keys retrievable for as long as any backup encrypted with them is still in retention.

### Off-site practice: the 3-2-1 rule

- **3** copies of data total (production + 2 backups).
- **2** different media/storage types (e.g. local disk snapshot + cloud object storage) — protects against a failure mode specific to one medium.
- **1** copy off-site (different physical location/region from production) — protects against site-level disasters (data center fire, regional outage, ransomware that spreads laterally within one network).
- Practical minimum for most small teams: production DB + daily snapshot in the same region + nightly encrypted dump replicated to a different cloud region or different provider entirely.

### Retention policy design

Pick a grandfather-father-son style scheme and encode it in the backup automation, not in someone's memory:

- Daily backups retained for 7 days
- Weekly backups (e.g. every Sunday) retained for 4 weeks
- Monthly backups (e.g. first of month) retained for 6–12 months
- Adjust grains/durations to actual compliance or business requirements (financial/health data often mandates longer retention — check applicable regulation before shortening any default).
- Automate pruning — expired backups should be deleted by policy, not accumulate indefinitely (cost) or get manually deleted (risk of deleting something still needed).

### Restore testing — the critical, most-skipped practice

A backup that has never been restored is a hypothesis, not a backup.

1. Schedule a recurring "restore drill" (e.g. monthly) as an actual calendar/task-tracker item, not a someday intention.
2. Drill procedure: take the latest backup, restore it to an isolated environment (never production), run a data-integrity check (row counts, checksums, or application-level smoke test) against it.
3. Time the drill — this produces the real-world RTO (see below), which is often very different from the assumed one.
4. Record the result (pass/fail, duration, any issues) somewhere durable (runbook, ticket) so drift over time is visible.
5. Treat a failed drill as an incident: fix the backup process before the next drill, don't just note it and move on.

### RPO and RTO

- **RPO (Recovery Point Objective)**: maximum acceptable data loss, measured in time. "RPO of 1 hour" means it's acceptable to lose up to 1 hour of the most recent data in a disaster.
- **RTO (Recovery Time Objective)**: maximum acceptable downtime before service is restored.
- Setting realistic targets: start from business impact, not technical aspiration. Ask "what does one hour of data loss cost/mean to the business?" and "what does one hour of downtime cost/mean?" Map to tiers, e.g.:
  - Critical path (billing, auth): RPO minutes, RTO under 1 hour — requires PITR + hot standby/failover.
  - Core product data: RPO 1 hour, RTO few hours — PITR + automated restore procedure.
  - Internal/analytics data: RPO 24 hours, RTO 1 day — daily snapshot sufficient.
- Never set an RPO/RTO target the current backup design cannot actually meet — verify via the restore drill's measured duration, don't guess.

### Writing a disaster recovery (DR) plan document

A DR plan must contain, at minimum:
1. **Scenario list** — enumerate specific disasters this plan covers (database corruption, full region outage, accidental mass deletion, ransomware, credential compromise, key infrastructure provider outage). Generic "disaster" plans don't give responders anything actionable; each scenario needs its own steps where recovery differs.
2. **Roles** — who declares a disaster, who executes recovery, who communicates to stakeholders/customers, who has authority to make irreversible decisions (e.g. "restore from 6-hours-ago backup, accepting data loss").
3. **Step-by-step recovery procedure per scenario** — exact commands/console steps, not "restore the database" — a responder under pressure at 3am should be able to follow it without needing to improvise.
4. **Contact list** — names, roles, phone numbers (not just Slack handles — assume chat tools may be down), including external vendor/provider support contacts and account numbers.
5. Keep this document itself backed up and accessible outside the primary system it describes recovering (if your only copy of the DR plan is in the system that's down, it's useless).

### Failover mechanisms

- **Active-passive**: one primary serving traffic, one or more standby replicas kept in sync but idle. On failure, promote a standby to primary. Simpler, cheaper, but failover has a detection+promotion delay (seconds to minutes) and risk of missing the last few transactions depending on replication lag.
- **Active-active**: multiple nodes serving traffic simultaneously, each capable of handling the full load. No failover delay for already-routed traffic, but requires conflict resolution for concurrent writes to the same data — significantly more complex. Only worth the complexity when near-zero RTO is a real business requirement.
- **DNS failover basics**: point a short-TTL DNS record at the active endpoint; on failover, update the record to the new active endpoint. Client-side DNS caching means actual cutover time lags behind the TTL (a 60s TTL doesn't guarantee 60s cutover for all clients) — pair with health-check-based routing (e.g. a managed DNS health check or a load balancer / anycast approach) for faster, more reliable cutover than DNS alone.

### Data reconciliation after an incident

1. Identify the authoritative source of truth for the period in question (e.g. upstream system of record, event log, payment processor's own records) — restored data is a reconstruction, not automatically truth.
2. Compare restored state against that source of truth: record counts, checksums/hashes of key tables, spot-checks of high-value records (financial transactions, orders).
3. Produce a diff/gap report: what's missing, what's duplicated, what's inconsistent.
4. Replay or manually re-apply any transactions that occurred in the gap window (between last good backup and the failure) from the source of truth or from logs (application logs, message queue, upstream webhooks) if available.
5. Document the reconciliation outcome and any known permanent data loss, and communicate it to affected stakeholders rather than silently patching over gaps.

---

## 17. Code Quality & Maintainability

### SOLID principles, briefly, with a violation/fix example

- **S**ingle Responsibility, **O**pen/Closed, **L**iskov Substitution, **I**nterface Segregation, **D**ependency Inversion.
- Most actionable day-to-day: Single Responsibility and Dependency Inversion.

Violation (illustrative, pseudo-code — principle applies in any language):
```
class OrderProcessor {
  processOrder(order) {
    validate(order)
    chargeCreditCard(order)        // payment logic embedded directly
    sendConfirmationEmail(order)   // notification logic embedded directly
    writeToDatabase(order)         // persistence logic embedded directly
  }
}
```
This class has four reasons to change (validation rules, payment provider, email templates, storage schema) — a Single Responsibility violation, and it's hard to test without hitting real payment/email/DB.

Fix — extract responsibilities, depend on abstractions:
```
class OrderProcessor {
  constructor(validator, paymentGateway, notifier, repository) { ... }
  processOrder(order) {
    this.validator.validate(order)
    this.paymentGateway.charge(order)
    this.notifier.sendConfirmation(order)
    this.repository.save(order)
  }
}
```
Now each concern is independently testable (inject a fake payment gateway in tests) and independently replaceable (swap email provider without touching order logic) — this is Dependency Inversion in practice.

### DRY — and its over-application

DRY (Don't Repeat Yourself) means: don't duplicate *knowledge* — a business rule, a formula, a piece of domain logic. It does not mean "never write similar-looking code twice."

- **Anti-pattern — premature abstraction**: seeing two similar-but-not-identical pieces of code and immediately extracting a shared, parameterized function/class to "avoid duplication." This often produces a fragile abstraction that has to grow flags/branches every time the two use cases diverge further, becoming harder to read than the duplication it replaced.
- **Practical rule of thumb**: tolerate duplication the first two times you see a pattern. Abstract on the third occurrence, once the actual shared shape is clear from real examples rather than guessed in advance ("rule of three").
- Ask: "if I change this, do I actually want both call sites to change together?" If no (they represent different concerns that merely look similar today), keep them separate.

### KISS and YAGNI as decision filters

- **KISS** (Keep It Simple): when choosing between two designs that satisfy requirements equally, pick the one with fewer moving parts.
- **YAGNI** (You Aren't Gonna Need It): don't build configurability/genericity for a future requirement that isn't confirmed yet.
- Practical filter question before adding any abstraction layer, config flag, or plugin system: *"Is there a second real, current use case for this generality, or am I predicting one?"* If it's a prediction, build the concrete version now and refactor to generic when the second real use case actually arrives — refactoring later with two real examples in hand is cheaper and more accurate than guessing the right abstraction today.

### Type safety practices

- Statically typed languages: use the type system deliberately — avoid escape hatches (`any`, unchecked casts) except at genuine boundaries (deserializing unknown external input).
- Dynamically typed languages: use schema validation libraries at every boundary where external/untrusted shape enters the system (API request bodies, config file parsing, third-party API responses, message queue payloads). The validation step is the dynamically-typed equivalent of a type checker — it should run once at the boundary and produce a typed/validated object for the rest of the code to trust.
- Rule: validate at the edge, trust internally. Don't re-validate the same data deep inside business logic — that signals the boundary validation is incomplete or trust is misplaced.

### Naming conventions

- The specific convention (camelCase vs snake_case, verb-first vs noun-first function names) matters far less than applying one convention consistently across the whole codebase.
- Pick (or inherit) a convention per language/ecosystem norm, document it once (in a style guide or linter config), and enforce it via tooling (formatter/linter) rather than code review nitpicking.
- Name things for what they *are* or *do*, not for their implementation detail or current call site (a name tied to one caller rapidly goes stale as the code is reused elsewhere).

### Coding standards + linter/formatter + pre-commit hook pattern

Regardless of language, the same three-layer setup applies:
1. **Formatter** — automatically rewrites code style (whitespace, line length, quote style) with zero judgment calls. Removes style debates entirely from code review.
2. **Linter** — flags likely bugs and anti-patterns (unused variables, unreachable code, suspicious comparisons) beyond pure style.
3. **Pre-commit hook** — runs both automatically before a commit is allowed, so style/lint issues never reach the shared repo or CI in the first place.

Illustrative hook config (works the same way with any language's formatter/linter swapped in):
```yaml
# .pre-commit-config.yaml (pattern — substitute your language's tools)
repos:
  - repo: local
    hooks:
      - id: format
        name: format code
        entry: <formatter-command>
        language: system
      - id: lint
        name: lint code
        entry: <linter-command>
        language: system
```
Also run the same checks in CI (don't rely solely on local hooks, which can be bypassed with `--no-verify`).

### Effective code review

What to actually look for, in priority order:
1. **Correctness** — does it do what it claims; are edge cases (empty input, null, concurrent access, large input) handled?
2. **Security** — injection risks, auth/authz checks present, secrets not hardcoded, input validated.
3. **Readability/maintainability** — will the next person (including future-you) understand this without the author present?
4. Style/formatting — should be caught by the linter/formatter, not the reviewer's attention; if a reviewer is commenting on tabs vs. spaces, that's a tooling gap to fix, not a review finding.

Giving feedback well: be specific (point to the exact line/concern, not "this feels off"), distinguish blocking issues from suggestions explicitly (e.g. prefix nit: for optional style preferences), explain *why* for non-obvious requests, and default to asking a question ("what happens if this list is empty?") over asserting a fix when unsure.

Receiving feedback well: treat review comments as being about the code, not the author; ask for clarification rather than guessing intent; it's fine to push back on a suggestion with reasoning — review is a conversation, not a one-way gate.

### Refactoring approach

- Refactor in small, safe steps: one behavior-preserving change at a time, each independently committable and revertible.
- Tests are the safety net that makes refactoring safe — don't refactor code with no test coverage without first adding characterization tests that lock down current behavior.
- Avoid big-bang rewrites ("let's rewrite this module from scratch"): they take longer than estimated, freeze feature work, and the final cutover is high-risk. Prefer incremental strangler-pattern replacement — build the new path alongside the old, migrate call sites gradually, remove the old path last.

### Technical debt management

- Track debt explicitly as backlog items (ticket/issue per debt item), not as a mental note or a `// TODO` comment that never surfaces anywhere else.
- Each tracked debt item should note: what the shortcut was, why it was taken, and what the cost of leaving it is (so prioritization is possible later without re-deriving context).
- Review the debt backlog on a cadence (see Group 20) rather than only when it becomes painful.

### Dependency management practices

- Commit lockfiles (or your ecosystem's equivalent exact-version manifest) to ensure reproducible builds across machines and CI.
- Update dependencies on a regular cadence (e.g. monthly), not only when forced by a vulnerability alert — small frequent updates are lower-risk than large infrequent ones.
- Vet new dependencies before adding: check maintenance activity (recent commits/releases), license compatibility, size/footprint, and whether the problem is simple enough to not need a dependency at all.
- Run automated dependency vulnerability scanning in CI and treat flagged critical/high vulnerabilities as blocking.

### Design patterns

For a structured overview of common design patterns and when to apply them, see `design-questions.md` in this skill.

### Static analysis tool category

Two layers, both worth having:
- **Linters**: fast, surface-level pattern matching (unused vars, style, common mistakes).
- **Deeper static analyzers**: data-flow/type-based analysis that can catch null-dereference risks, security vulnerabilities (taint analysis for injection), and dead code at a level linters can't reach. Run these in CI even if slower than the linter, since they typically catch a different class of issue.

### Git workflow: trunk-based vs. Git flow

- **Trunk-based**: everyone merges small, frequent changes directly to a single main branch (behind feature flags if incomplete). Low merge friction, fast feedback, well-suited to small teams and continuous deployment.
- **Git flow**: long-lived develop/release/feature branches with formal merge points. More ceremony, more merge conflict surface, but gives clearer release boundaries — better suited to teams shipping versioned releases on a fixed schedule (e.g. installed software, embedded firmware) rather than continuous deployment.
- For a small team shipping a web service continuously: trunk-based is almost always the better trade-off — less branch-management overhead for a team too small to need the extra process.

### Pull request standards

- Keep PRs small (reviewable in one sitting — a rough guideline is under ~400 lines changed, excluding generated/lockfile diffs).
- Use a description template covering: what changed, why, how it was tested, and any deployment/rollout considerations.
- Require CI to pass (tests, lint, build) before merge is allowed — enforce via branch protection, not convention.

### Responsible AI-assisted development

- Review AI-generated code with the same (or more) scrutiny as human-written code — it is not exempt from the correctness/security/readability review above.
- Don't commit code you don't understand — if an AI-generated block does something non-obvious, ask for or work out the explanation before merging it; "I don't know why but it passed the test" is not an acceptable justification for a commit.
- Pay particular attention to AI-introduced security issues (overly permissive defaults, missing input validation, hardcoded sample credentials) — these are common failure modes of generated code and often won't trigger linters.

---

## 18. Multi-tenancy & SaaS Engineering

### Tenant identification strategies

- **Subdomain-based** (`tenant1.app.com`): clear separation, works well with DNS-level routing and per-tenant TLS, but requires wildcard DNS/cert management.
- **Path-based** (`app.com/tenant1/...`): simpler infra (single domain/cert), but tenant context must be threaded through routing explicitly and is slightly easier to leak across route-handling bugs.
- **Header-based** (custom header carries tenant ID): common for API-only/internal services; not suitable for browser-facing apps where users navigate by URL.
- **Resolved from authenticated user**: tenant ID derived server-side from the logged-in user's account record, not from client-supplied input at all. Most secure option for the ID itself (client cannot spoof it by editing a URL/header) — combine with one of the above for routing, but always re-derive and verify the authoritative tenant ID server-side rather than trusting whatever the client claims in a URL/header.

### Tenant isolation models

| Model | Isolation | Cost/Ops overhead | Best for |
|---|---|---|---|
| Shared DB, shared schema (`tenant_id` column) | Lowest (logical only) | Lowest | Large tenant counts, low per-tenant compliance requirements |
| Schema-per-tenant | Medium | Medium | Mid-size tenant counts, moderate compliance needs |
| Database-per-tenant | Highest | Highest | Few large tenants, strict compliance/data-residency requirements |

- **Shared DB + shared schema**: cheapest to run and scale to many tenants, but every single query must filter by `tenant_id` — a missed filter is a cross-tenant data leak. Mitigate with enforced row-level security (see below) as a backstop, not reliance on application code alone.
- **Schema-per-tenant**: each tenant gets its own schema within one database instance. Middle ground — stronger isolation than a shared table, but still shares the underlying DB engine/instance, so a noisy-neighbor tenant can still affect others' performance, and schema count becomes an operational variable (migrations must run per-schema).
- **Database-per-tenant**: each tenant gets a fully separate database (or even separate server). Strongest isolation and easiest to reason about for compliance (can show a specific tenant's data is physically/logically separate), but highest operational cost — migrations, backups, and monitoring all multiply per tenant, and this doesn't scale past a tenant count in the dozens/hundreds without serious automation investment.
- **Decision guidance**: choose based on (a) compliance/contractual requirements (does a customer require physically separate data? → database-per-tenant), (b) tenant count (thousands of small tenants → shared schema, dozens of large/enterprise tenants → database-per-tenant), (c) ops capacity (a small team should avoid database-per-tenant until they have automation to manage it at scale).

### Tenant-aware caching

- Namespace every cache key with the tenant ID: `tenant:{tenant_id}:resource:{resource_id}`, never a bare `resource:{resource_id}` key in a multi-tenant system — a bare key is a direct cross-tenant data leak vector the moment two tenants have a resource with the same ID.
- Apply the same namespacing discipline to any shared in-memory cache, CDN cache key, or search index.

### Tenant-aware authorization — defense in depth

- Every data-access query/check must be scoped to the current tenant — never rely on an ID being "hard to guess" as the only protection.
- Apply scoping at more than one layer so a bug in one layer doesn't become a full breach:
  1. Application layer: every query includes a `WHERE tenant_id = :current_tenant` (or ORM-level default scope).
  2. Database layer backstop: for Postgres-family databases, enable Row-Level Security (RLS) policies tied to a session variable set to the current tenant ID, so even a query that forgets the application-layer filter is rejected/filtered at the database level. This is the single highest-leverage defense-in-depth control for the shared-schema model.
  3. API/authz layer: verify the authenticated user's tenant membership matches the tenant ID being requested on every request, not just at login.

### Subscription/billing lifecycle

States and what each should trigger:
- **Trial**: full or limited feature access, time-boxed. Trigger: countdown reminders, trial-expiry handling (auto-downgrade or require card).
- **Active**: full access per plan tier. Trigger: usual billing cycle charges, entitlement sync.
- **Past due**: payment failed. Trigger: retry billing (dunning), notify tenant, grace period before restricting access — don't hard-cut access immediately, since payment failures are often transient (expired card, bank hiccup).
- **Cancelled**: tenant opted out or grace period expired. Trigger: revoke access per contract terms, schedule data retention/export window before deletion, stop billing.
- Model these as an explicit state machine (see Group 19 state diagram guidance) rather than scattered boolean flags (`is_active`, `is_trial`) that can drift into inconsistent combinations.

### Feature entitlements

- Map plan tier → available features via a config/data structure (e.g. a database table or config file: `plan_id -> [feature_keys]`), not scattered `if (user.plan === 'pro')` checks spread through the codebase.
- Centralize the entitlement check into a single function/service (`hasFeature(tenant, featureKey)`) called everywhere access needs gating — this makes adding a plan tier or moving a feature between tiers a config change, not a code change across many files.

### Usage metering and quota enforcement

- Record usage events (API calls, storage consumed, seats used) against the tenant as they happen, aggregated per billing period.
- Enforce quotas at the point of action (reject/throttle the action when over quota) rather than only reporting overage after the fact, unless the business model is deliberately usage-based billing (then allow overage and bill for it instead of blocking).
- Keep metering data queryable per-tenant for both billing and the tenant's own usage-dashboard needs.

### Tenant onboarding flow

Automate provisioning rather than manual setup:
1. Tenant record created (plan tier, identification key assigned — subdomain/tenant_id).
2. Isolated resources provisioned per the chosen isolation model (schema created, or shared-schema row seeded).
3. Default roles/permissions and an initial admin user created.
4. Welcome/setup communication triggered.
5. Entitlements activated per plan tier.
Make this a single automated pipeline (script/workflow) so onboarding time and consistency don't depend on manual steps.

### Tenant data export (compliance/offboarding)

- Provide export in a standard, portable, non-proprietary format (e.g. CSV/JSON bundles) rather than a proprietary dump only your system can read.
- Include all tenant-owned data: core records, configuration/settings, uploaded files/attachments, and audit logs if applicable.
- Document explicitly what is *not* included (e.g. internal system metadata, other tenants' aggregated analytics that might reference this tenant).
- Automate this as a self-service action where feasible — manual exports don't scale and create delay risk against compliance deadlines (e.g. GDPR data portability requests).

### Custom domains

- Let tenants map their own domain (`app.tenant.com`) to the platform via a CNAME record.
- Automate TLS certificate issuance per custom domain (e.g. via Let's Encrypt's ACME protocol) rather than manual cert requests — this must scale with tenant count.
- Verify domain ownership before activating (DNS TXT record challenge) to prevent a tenant from claiming a domain they don't control.

### White-label / branding architecture

- Store branding (logo, color scheme, custom copy) as per-tenant configuration (DB row or config object), not as a hardcoded value anywhere in templates/components.
- Load branding config at runtime based on the resolved tenant context (same resolution used for tenant ID) and inject into the rendering layer (CSS variables, template variables) — avoid separate code branches or builds per tenant, which doesn't scale.

---

## 19. Documentation & Engineering Management

### PRD (Product Requirements Document) structure

- **Problem** — what user/business problem exists, backed by evidence (data, user feedback, support tickets).
- **Goals** — what success looks like, ideally with target outcomes.
- **Non-goals** — explicitly out of scope, to prevent scope creep and misaligned expectations.
- **Requirements** — functional requirements, prioritized (e.g. must-have vs. nice-to-have).
- **Success metrics** — measurable criteria to evaluate after launch (not vague "users will be happier").

### Technical Design Document (TDD) structure

- **Context** — the problem and relevant system background a reader needs to follow the design.
- **Proposed design** — the chosen approach, in enough detail to implement from.
- **Alternatives considered** — other approaches evaluated and why they were rejected (prevents re-litigating the same options later and shows the decision wasn't arbitrary).
- **Trade-offs** — what the chosen design sacrifices (performance, complexity, cost) in exchange for what it gains.
- **Rollout plan** — how the change ships safely (feature flags, phased rollout, migration steps, rollback plan).

### System architecture diagrams — C4 model levels

- **Context**: the system as one box, showing its users and the other systems it talks to. Use when explaining to a non-technical or cross-team audience "what is this and what does it connect to."
- **Container**: breaks the system into its deployable units (web app, API service, database, queue) and how they communicate. Use for onboarding engineers or planning infrastructure changes.
- **Component**: breaks one container into its internal modules/components. Use when designing or documenting the internals of a specific service.
- (A fourth "Code" level exists in the full C4 model but is rarely maintained as a hand-drawn diagram — code itself, or auto-generated class diagrams, serve that purpose better.)
- Pick the level matching the audience/purpose; don't default to the most detailed level for every document.

### ERD (Entity-Relationship Diagram) conventions

- One box per entity/table, listing key fields (primary key marked distinctly, foreign keys noted).
- Lines between entities annotated with cardinality (one-to-one, one-to-many, many-to-many).
- Keep it at the logical level (entities and relationships) separate from a physical schema dump (exact column types) unless the audience specifically needs the physical detail.

### Sequence diagrams — use cases

Use when illustrating a multi-step interaction across components/services/actors over time (e.g. "user submits an order" touching frontend → API → payment service → database → notification service). Shows ordering and request/response direction clearly in a way a static architecture diagram cannot.

### State machine diagrams — use cases

Use when an entity has a defined set of states and the valid transitions between them matter (e.g. the subscription lifecycle in Group 18, or an order's status flow: pending → paid → shipped → delivered/cancelled). Makes illegal transitions visible and reviewable before they're encoded as scattered boolean logic in code.

### API specification practice

- Maintain an OpenAPI/Swagger (or equivalent) specification as the standard, machine-readable source of truth for any HTTP API.
- Keep it in sync with the actual code — prefer generating the spec from code annotations/types where tooling supports it, or generating code/client stubs from the spec, over maintaining both by hand in parallel (hand-maintained pairs drift).
- Include request/response schemas, auth requirements, and error response shapes, not just happy-path endpoints.

### ADR (Architecture Decision Record) template

```
# ADR 003: Use PostgreSQL for primary datastore

Status: Accepted

Context:
We need a primary datastore for the new service. Requirements include
relational integrity for order/payment data, mature tooling, and team
familiarity. Candidates considered: PostgreSQL, MySQL, MongoDB.

Decision:
We will use PostgreSQL as the primary datastore.

Consequences:
- Gain strong relational integrity and mature ecosystem tooling (the team
  already has operational experience with it).
- Must plan for horizontal scaling via read replicas or sharding if write
  volume later exceeds a single primary's capacity.
- Document review in 12 months if write throughput approaches observed
  single-node ceiling.
```
Keep ADRs immutable once accepted — a changed decision gets a *new* ADR that supersedes the old one, preserving the historical record of why the original choice was made.

### README structure

A good README must contain:
- What the project is (one paragraph, no jargon assumed).
- How to run it locally (exact commands, from a clean checkout).
- How to test it (exact commands).
- How to deploy it (or a pointer to the deployment guide).
- Any required environment variables/secrets setup, without putting actual secret values in the file.

### Environment setup guide practice

Goal: a new developer should be running the project locally in under an hour, following the guide exactly with no undocumented tribal knowledge required.
- List exact prerequisite versions (language runtime, package manager, local services like a database) with install commands or links.
- List every required environment variable with a description of what it is and where to obtain a working value (e.g. "ask a team lead for a dev API key" is acceptable if a real key can't be shared in docs).
- Include a "verify it worked" step (e.g. a health-check endpoint to hit, or a test suite to run) so the new developer knows they succeeded.

### Deployment guide practice

Document the exact steps to ship a change to each environment (staging, production): build step, how artifacts are produced, how they're promoted, any required approvals/gates, and how to verify the deploy succeeded post-release.

### Runbook structure

A runbook addresses one specific operational scenario. Structure:
- **Trigger/symptom** — how you know this situation is happening (e.g. "disk usage alert fires at 90%").
- **Diagnosis steps** — exact commands/dashboards to check to confirm the situation and understand scope.
- **Resolution steps** — exact, ordered actions to take (e.g. "1. identify largest tables/logs, 2. archive or delete per retention policy, 3. if still above 80%, provision additional disk").
- **Escalation** — when and to whom to escalate if resolution steps don't resolve it.
- Write runbooks for scenarios before they happen, based on anticipated failure modes, not only after the first real incident forces one into existence.

### Test plan structure

- **Scope** — what's being tested (feature/release) and explicitly what's not.
- **Test approach** — unit/integration/e2e/manual split, and why.
- **Test cases** — specific scenarios including edge cases, with expected results.
- **Environment/data needs** — what test environment and test data setup is required.
- **Exit criteria** — what result means "ready to ship" (e.g. all critical-path cases pass, no open severity-1 bugs).

### Incident report template

- **Summary** — one paragraph: what happened, impact, duration.
- **Timeline** — timestamped sequence of detection, escalation, mitigation, resolution.
- **Root cause** — the actual underlying cause (not just the trigger — "a deploy caused it" is a trigger; "the deploy lacked a rollback-safe migration check" is closer to root cause).
- **Impact** — quantified (users affected, duration, data loss if any, revenue if applicable).
- **Action items** — specific, owned, tracked follow-ups to prevent recurrence, each with an owner and due date, not a vague "we'll be more careful."
- Keep it blameless: focus on systemic/process causes, not individual fault, so people report honestly in future incidents instead of covering up.

### Changelog practice

Follow a "Keep a Changelog" style format: group entries under a version/date header into categories — Added, Changed, Deprecated, Removed, Fixed, Security. Write entries for the reader of the software (what changed for them), not as a raw commit log dump.

```
## [1.4.0] - 2026-11-03
### Added
- Export tenant data as CSV from the admin panel.
### Fixed
- Resolved an issue where quota checks did not reset at billing cycle rollover.
### Security
- Patched a dependency with a known vulnerability (see advisory XYZ).
```

### Data dictionary practice

Document, per table/entity and field:
- Field name, type, whether nullable.
- Plain-language meaning, especially for non-obvious business fields (e.g. a `status` field's exact set of valid values and what each means; a seemingly generic `amount` field's currency/unit and whether it's gross or net).
- Where the value originates (user input, computed, synced from an external system) — essential for debugging data-quality issues later.

### Permission matrix

A table of role × resource × action, making authorization logic auditable at a glance:

| Role | Orders | Users | Billing |
|---|---|---|---|
| Admin | Create/Read/Update/Delete | Create/Read/Update/Delete | Read/Update |
| Manager | Create/Read/Update | Read | Read |
| Member | Read | Read (own) | — |

Keep this in sync with the actual authorization code — ideally generate the matrix from the code's role/permission definitions rather than maintaining it by hand, which drifts.

### Risk register practice

Track known risks explicitly, each with:
- Description of the risk.
- Likelihood (e.g. low/medium/high or a rough probability).
- Impact if it materializes.
- Mitigation plan (what's being done to reduce likelihood or impact) and owner.
- Review the register periodically (pairs well with the architecture/tech-debt review cadence in Group 20) rather than writing it once and forgetting it.

---

## 20. Cost Optimization & Continuous Improvement

### Tracking infrastructure cost

- Tag every cloud resource with at minimum: project/service, environment (prod/staging/dev), and owner/team — untagged resources become impossible to attribute when the bill needs explaining.
- Use the cloud provider's cost dashboard/cost-explorer tooling as the primary source, filtered by those tags, to see cost broken down by service/environment/team.
- For a single-VPS/simple-hosting setup without a cloud cost dashboard, the monthly invoice itself is the baseline — track it over time in a simple spreadsheet/log so trend changes (a sudden jump) are visible rather than absorbed unnoticed into "the bill."

### Cost per request / cost per user

- Formula: `total infrastructure cost (period) / total requests or monthly active users (same period)`.
- Track this derived metric over time, not just absolute cost — absolute cost naturally rises with growth; cost *per unit* rising while usage grows flags inefficiency (e.g. a regression causing more expensive queries per request) that raw cost tracking alone would mask.

### Resource utilization review (right-sizing)

- Periodically check actual CPU/RAM/disk utilization against what's provisioned (most cloud providers and VPS dashboards expose this).
- A server consistently running at 10-20% utilization is over-provisioned — downsize to reduce cost; a server frequently near 90%+ is under-provisioned and at risk of performance incidents — upsize proactively rather than waiting for an outage.
- Do this review on a cadence (monthly/quarterly), since traffic patterns shift over time and a sizing decision made at launch may no longer fit.

### Storage lifecycle management

- Define a retention policy for each category of stored data (logs, backups, uploaded files, analytics events) — not all data needs to be kept forever.
- Move data past its "hot" access window to cheaper storage tiers (e.g. infrequent-access or archive-tier object storage) rather than leaving everything in the most expensive, fastest tier indefinitely.
- Delete data that's genuinely past its retention requirement — automate this (lifecycle rules on the storage bucket/system) rather than relying on manual cleanup, which won't happen consistently.

### Dependency optimization

- Periodically audit for unused packages/imports (tooling can detect dead dependencies in most ecosystems) and remove them — each unused dependency is attack surface and bundle/image weight for no benefit.
- Reduce bundle size (frontend) or image size (containerized deployments) by checking for duplicate dependencies, unnecessarily large libraries where a smaller alternative covers the actual usage, and unused code paths that can be tree-shaken or excluded.

### Third-party API cost tracking

- For any metered third-party API (payment processing, AI/LLM APIs, SMS/email providers, mapping APIs), track usage against the vendor's own billing dashboard regularly, not just at month-end when the invoice arrives.
- Set up spend alerts/budget caps with the vendor where supported, so a bug (e.g. an infinite retry loop hitting a paid API) triggers an alert instead of a surprise invoice at the end of the billing cycle.

### Product metrics: activation, retention, churn

- **Activation**: the point a new user experiences the product's core value (define a specific event, e.g. "completed first project," not just "signed up").
- **Retention**: the percentage of users still active N days/weeks after signup — track as a cohort curve (what % of each signup cohort is still active over time), not a single aggregate number, which hides whether retention is improving or worsening for newer users.
- **Churn**: the rate at which active users/subscriptions stop (cancel/go inactive) over a period. For subscription businesses, track both user churn and revenue churn (the latter weights by account value — losing one large account matters differently than losing one small one).

### Funnel analytics approach

- Define the conversion funnel as an explicit ordered sequence of steps toward a goal (e.g. landing page view → signup started → signup completed → first action taken → paid conversion).
- Instrument each step as a trackable event, then measure the drop-off rate between each consecutive pair of steps — this pinpoints exactly where users are abandoning, rather than only knowing an aggregate conversion rate from start to end.

### Structured user feedback collection

- In-app feedback widget for low-friction, in-the-moment input.
- Periodic surveys (e.g. NPS or a targeted satisfaction survey) for broader, scheduled sentiment tracking.
- Support ticket theme analysis — periodically categorize/tag incoming support tickets and review the most common themes; recurring ticket categories often point directly at product gaps or usability issues worth prioritizing over purely anecdotal feedback.

### Feature usage tracking

- Instrument feature-level usage events (not just page views) so decisions about what to deprecate are based on actual usage data, not assumption.
- Review usage data before removing or investing further in a feature — a feature with near-zero usage is a deprecation candidate; a feature with heavy usage but frequent support complaints is an investment candidate.

### A/B testing basics

- Worth the complexity when: the change is high-stakes/high-traffic enough that a wrong call has real cost, and there's enough traffic volume to reach statistical significance in a reasonable time window.
- A simple before/after comparison is good enough when: traffic is low (an A/B test would take too long to reach significance), the change is low-risk/easily reversible, or the team lacks the infrastructure to run proper randomized experiments yet. Don't build A/B testing infrastructure before it's actually needed (ties back to YAGNI in Group 17) — a well-reasoned before/after comparison with monitoring is a legitimate default for a small team.

### Engineering metrics: DORA metrics

Four widely-used metrics for engineering delivery health, briefly:
- **Deploy frequency**: how often code is deployed to production. Higher generally indicates smaller, lower-risk batches and faster feedback.
- **Lead time for changes**: time from code committed to code running in production. Shorter means faster value delivery and easier debugging (smaller diffs to reason about per deploy).
- **Change failure rate**: percentage of deployments that cause a failure in production requiring remediation.
- **Time to restore service**: how long it takes to recover from a production failure.
- Track these over time to notice directional trends (getting better/worse), not to hit arbitrary absolute benchmarks — the right target depends heavily on team size and system criticality.

### Technical debt review cadence

Hold a periodic, recurring review (e.g. end of each sprint/month) of the tracked tech-debt backlog (see Group 17) — review as a standing agenda item, not an ad hoc "let's talk about debt sometime." Use the review to actively re-prioritize debt items against current feature work, not merely to re-confirm they're still there.

### Architecture review cadence

Hold a periodic (e.g. quarterly or at major milestones) architecture review using a framework-agnostic structured checklist. AWS's Well-Architected Framework's six pillars are a usable structure regardless of actual cloud provider or stack:
1. **Operational excellence** — can the team operate and monitor the system effectively?
2. **Security** — are access controls, data protection, and incident response adequate?
3. **Reliability** — can the system recover from failure and meet its availability targets?
4. **Performance efficiency** — is compute/storage/network usage matched to actual need?
5. **Cost optimization** — is spend proportional to value delivered (ties directly to this group's earlier sections)?
6. **Sustainability** — is resource usage minimized where it doesn't compromise other pillars?
Walk through each pillar against the current system, note gaps, and feed significant gaps into the tech-debt backlog or a dedicated remediation plan, rather than treating the review itself as the deliverable.
