# How-To Reference: Groups 01–05

**Note on stack:** the code/config snippets below are written against NestJS/Next.js/PostgreSQL/Prisma/Redis/BullMQ as one concrete, currently-familiar stack to make the patterns tangible — but the *principles* (how to write an ERD, a transactional ledger table, an ADR, an idempotency-safe API) apply the same way in Spring/Django/Rails/Go/.NET or any other backend, and in any relational DB. If a future project uses a different stack, translate the pattern, don't assume the stack is fixed. See `references/design-questions.md` for the stack-neutral reference architecture table, and check for current tooling per the "propose current technology options" section of SKILL.md rather than treating this stack as mandatory.

This doc is written for an AI coding agent to act on directly. Each section gives concrete templates, commands, and code — use them as-is or adapt to the specific project's actual stack.

---

## 01. Product Discovery

### 1.1 Problem Definition one-pager

Create `docs/discovery/problem-definition.md`:

```markdown
# Problem Definition: <feature/product name>

## Problem statement
Who has this problem, what is it, when does it occur, and what is the cost of not solving it?
(1-3 sentences, no solution language.)

## Evidence
- Data point / quote / support ticket count / observed workflow friction
- Source: <where this came from — interview, log, ticket system>

## Who is affected
<role/segment> — frequency: <daily/weekly/per-order> — severity: <blocking/annoying/nice-to-fix>

## Current workaround
What do people do today without this feature? (manual spreadsheet, email, nothing)

## Cost of inaction
Lost revenue / time / errors / compliance risk if this is not solved in <timeframe>.

## Non-goals
Explicitly what this is NOT trying to solve right now.
```

Rule of thumb: if you cannot fill "Evidence" with something concrete, you are guessing — go collect one real example before writing requirements.

### 1.2 Stakeholder Analysis

Table format, `docs/discovery/stakeholders.md`:

| Stakeholder | Interest | Influence (H/M/L) | Expectation | Communication need |
|---|---|---|---|---|
| Clinic ops manager | Accurate inventory | H | Zero stockouts | Weekly report |
| Partner (RegenX) | Correct balance payout | H | Real-time balance accuracy | Dashboard + email on discrepancy |
| End customer | Fast checkout | M | <3s checkout | None (indirect) |
| Compliance/legal (VN) | PDPD compliance | H | Data stays compliant | Sign-off before launch |

Use Power/Interest grid mentally: High influence + High interest = manage closely (demo to them every sprint); High influence + Low interest = keep satisfied (brief summaries only).

### 1.3 User Persona (lightweight)

```markdown
## Persona: Clinic Front Desk Staff ("Mai")
- Goals: Check in patients fast, avoid double-booking
- Tech comfort: Medium (uses Zalo, Excel daily)
- Device: Desktop in clinic, sometimes phone
- Frustrations: Current system requires 5 clicks to reschedule
- Success looks like: Reschedule in 1 click, SMS auto-sent
```

Keep personas to 3-5 per product. Don't over-invest — one paragraph + bullet list is enough for a solo dev; a 2-page persona doc nobody rereads is wasted time.

### 1.4 User Journey Map

Simple table is enough — don't reach for a diagramming tool unless the journey is genuinely branching:

| Stage | User action | Touchpoint | Pain point | Opportunity |
|---|---|---|---|---|
| Discover | Sees ad | Facebook | — | Track UTM |
| Book | Fills form | Landing page (Next.js) | Form too long | Reduce to 3 fields |
| Confirm | Gets SMS | Zalo/SMS gateway | Delayed SMS | Use BullMQ with retry |
| Visit | Checks in | Front desk app | Manual lookup | QR code check-in |
| Pay | Pays invoice | POS/Stripe-like | — | — |
| Follow-up | Gets reminder | Email/n8n | Generic message | Personalize via template |

### 1.5 Business Workflow Diagram

Use Mermaid (renders in GitHub/most markdown viewers, no extra tooling):

```mermaid
flowchart TD
    A[Order created] --> B{Payment received?}
    B -- Yes --> C[Reserve inventory]
    B -- No --> D[Auto-cancel after 15 min]
    C --> E[Notify warehouse]
    E --> F[Shipped]
    F --> G[Mark delivered]
```

Store these next to the related module: `apps/api/src/modules/orders/docs/order-workflow.md`.

### 1.6 Business Rules doc

A flat list, not prose — rules should be independently testable:

```markdown
# Business Rules: Order Module

BR-01: An order cannot be shipped before payment is confirmed OR it is marked COD.
BR-02: Inventory is reserved for 15 minutes after order creation; released if unpaid.
BR-03: A partner balance can go negative only if partner.allowNegativeBalance = true.
BR-04: Refunds over 5,000,000 VND require manager approval (status: PENDING_APPROVAL).
BR-05: A visa case cannot move to "Interview Scheduled" without all required documents uploaded.
```

Each BR-id should map to an acceptance criterion and ideally a unit test name (`BR-01`, `BR-02` in test descriptions) so traceability is grep-able.

### 1.7 MVP Definition

Use MoSCoW directly inside the MVP doc:

```markdown
# MVP: <Product>

## Must have (MVP blocks launch without these)
- User login (email/password)
- Create/view orders
- Basic payment status tracking

## Should have (launch without, add within 4 weeks)
- Email notifications
- CSV export

## Could have (backlog)
- Multi-currency
- Mobile app

## Won't have (this phase)
- Multi-tenant white-labeling
```

Hard rule: "Must have" list should be small enough to build in 4-8 weeks solo. If it's not, split the MVP again.

### 1.8 Acceptance Criteria (Given/When/Then)

Attach directly to each user story:

```gherkin
Feature: Order cancellation
  Scenario: Customer cancels unpaid order within window
    Given an order with status "PENDING_PAYMENT" created 5 minutes ago
    When the customer requests cancellation
    Then the order status becomes "CANCELLED"
    And reserved inventory is released
    And no refund is triggered

  Scenario: Customer attempts to cancel a shipped order
    Given an order with status "SHIPPED"
    When the customer requests cancellation
    Then the system returns 409 Conflict
    And the error code is "ORDER_NOT_CANCELLABLE"
```

### 1.9 Lightweight Product Analytics (PostHog)

Self-hosted (fits the Hetzner/Docker Compose setup) or cloud (faster to start). Recommended: start with PostHog Cloud free tier, migrate to self-hosted later if volume grows.

Install in Next.js:
```bash
npm install posthog-js
```

```ts
// lib/posthog.ts
import posthog from 'posthog-js'

if (typeof window !== 'undefined') {
  posthog.init(process.env.NEXT_PUBLIC_POSTHOG_KEY!, {
    api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST ?? 'https://app.posthog.com',
    capture_pageview: true,
    person_profiles: 'identified_only',
  })
}
export default posthog
```

Backend event capture (NestJS), useful for server-side conversion events (e.g. payment success which shouldn't rely on client JS):
```bash
npm install posthog-node
```
```ts
// posthog.service.ts
import { PostHog } from 'posthog-node'

export const posthogClient = new PostHog(process.env.POSTHOG_KEY!, {
  host: process.env.POSTHOG_HOST ?? 'https://app.posthog.com',
})

// usage in a service
posthogClient.capture({
  distinctId: order.userId,
  event: 'order_paid',
  properties: { orderId: order.id, amount: order.total, currency: 'VND' },
})
```

Self-hosted via Docker Compose (minimal footprint, use for cost control on a VPS):
```yaml
# docker-compose.posthog.yml (optional, only if self-hosting)
services:
  posthog:
    image: posthog/posthog:latest
    environment:
      - DATABASE_URL=postgres://posthog:posthog@posthog-db:5432/posthog
      - REDIS_URL=redis://posthog-redis:6379
    ports:
      - "8000:8000"
```
For a solo dev, prefer PostHog Cloud (free tier covers early-stage volume) — self-hosting analytics adds ops burden that isn't worth it before product-market fit.

Minimum event set to track from day one: `signup`, `login`, `order_created`, `order_paid`, `order_cancelled`, `feature_x_used`. Don't over-instrument — pick the 5-8 events that answer "is this working," not everything that moves.

### 1.10 Feature Prioritization: RICE and MoSCoW

RICE score = (Reach × Impact × Confidence) / Effort

```markdown
| Feature | Reach (users/mo) | Impact (0.25-3) | Confidence (%) | Effort (person-weeks) | RICE score |
|---|---|---|---|---|---|
| QR check-in | 500 | 2 | 80% | 1 | 800 |
| Multi-currency | 50 | 1 | 50% | 4 | 6.25 |
```

Impact scale: 3 = massive, 2 = high, 1 = medium, 0.5 = low, 0.25 = minimal.
Confidence: 100% = high confidence (data-backed), 80% = medium, 50% = low (guess).

Use RICE for ranking a backlog of 10+ items; use MoSCoW (section 1.7) for scoping a single release. Don't use both for the same decision — RICE for "what next," MoSCoW for "what's in this box."

### 1.11 Cost-Benefit Analysis

```markdown
# Cost-Benefit: Build vs buy email verification service

## Option A: Build (custom SMTP + token verification)
- Dev cost: ~3 days (~$300 opportunity cost at solo-dev rate)
- Ongoing: SMTP hosting ~$5/mo, maintenance risk (deliverability issues)
- Benefit: Full control, no per-verification fee

## Option B: Buy (e.g. a transactional email API)
- Setup cost: ~2 hours
- Ongoing: $0.001-0.01/email, scales with volume
- Benefit: Deliverability handled, faster to ship

## Recommendation
Buy for MVP (ship speed matters more than the marginal cost at <10k emails/mo);
revisit build if volume exceeds breakeven point (~50k emails/mo where buy cost > build+maintenance cost).
```

Always include a numeric breakeven point where possible — "it depends" without a number isn't a decision aid.

---

## 02. Requirements Engineering

### 2.1 Functional Requirements doc

```markdown
# FR Document: Order Module

FR-01: System shall allow authenticated users to create an order with 1+ line items.
FR-02: System shall calculate order total including tax and shipping.
FR-03: System shall send an order confirmation email within 60 seconds of payment success.
FR-04: System shall allow admin users to manually adjust order status with an audit log entry.
```

Each FR must be: testable (can write an acceptance test), atomic (one requirement per line), and traceable (map to BR-xx business rules from discovery and to a user story).

### 2.2 Non-Functional Requirements (NFRs) — how to pick real numbers

Don't copy "99.99% uptime, <100ms p99" from a template. Derive numbers from actual constraints:

```markdown
# NFR: Order API

## Availability
Target: 99.5% monthly uptime (~3.6 hours downtime/month allowed).
Reasoning: Single VPS, no multi-region failover budget. 99.5% is honest for
a single-Hetzner-server deployment with planned maintenance windows.
Don't claim 99.9%+ unless you have redundant infra (load balancer + 2+ app
nodes + managed DB failover) — otherwise it's a number you can't defend.

## Performance
Target: p95 < 400ms for read endpoints, p95 < 800ms for write endpoints
(involving DB transaction + cache invalidation).
Reasoning: Derived from Nginx + single NestJS instance + Postgres on same
VPS region as majority of users (Vietnam -> Hetzner Singapore/Germany —
pick Singapore region for VN-based users to keep network RTT <50ms;
Germany adds ~180-250ms RTT which eats your budget before the app even runs).

## Scalability
Target: Handle 200 concurrent users, 50 req/s sustained, 150 req/s burst
(e.g. flash sale).
Reasoning: Based on current customer base size (not aspirational "web scale"
numbers). Re-derive this number from real traffic/analytics (PostHog) every
quarter, not once at project start.

## Durability / Backup
Target: RPO (Recovery Point Objective) 24h, RTO (Recovery Time Objective) 4h.
Reasoning: Nightly pg_dump to offsite storage (e.g. Hetzner Storage Box or
S3-compatible). RPO of 24h is acceptable for this workload because X
(no financial settlement happens more than once/day) — if that's false for
your system (e.g. balance ledgers), RPO must be much smaller (use WAL
archiving / continuous backup instead).
```

Key method: for every NFR number, write down the *reasoning* sentence. If you can't justify the number from current infra/business facts, you wrote a wish, not a requirement.

### 2.3 Use Cases (full format, for complex flows)

```markdown
# UC-05: Process Visa Case Status Update

Actor: Caseworker (staff)
Preconditions: Case exists, caseworker has `case:update` permission
Trigger: Caseworker submits new status on case detail page

Main flow:
1. Caseworker selects new status from allowed transitions for current state
2. System validates transition is legal (see state machine, Architecture §3.6)
3. System checks required documents are uploaded for target status
4. System updates case status, writes audit log entry
5. System sends notification to client (SMS/email per client preference)

Alternate flows:
2a. Illegal transition requested -> system returns 409 with allowed transitions list
3a. Required documents missing -> system returns 422 listing missing document types

Postconditions: Case status updated, audit trail recorded, client notified
```

### 2.3.1 User Stories (format + example)

```markdown
As a <role>, I want to <action>, so that <benefit>.

Example:
As a caseworker, I want to be blocked from moving a case to "Interview Scheduled"
when required documents are missing, so that clients don't show up to interviews
unprepared.

Acceptance criteria: see Gherkin scenarios attached (section 1.8 pattern).
```

Keep stories small enough to finish in 1-3 days. If a story needs "and" to describe the action, split it.

### 2.4 Edge Case checklist (generic, apply per-feature)

```markdown
## Edge cases to check for any CRUD + money/status flow
- [ ] Concurrent updates to same record (two admins editing same order)
- [ ] Zero / negative / extremely large numeric input
- [ ] Empty list / single item / pagination boundary (page 0, last page +1)
- [ ] Duplicate submission (double-click submit, retried webhook)
- [ ] Partial failure mid-transaction (payment succeeds, email fails)
- [ ] Timezone edge cases (VN is UTC+7, no DST, but server/DB defaults may be UTC)
- [ ] Unicode / Vietnamese diacritics in names, search, sort
- [ ] Soft-deleted record referenced by a new record (FK pointing to deleted row)
- [ ] Permission check bypass via direct API call (not just UI-hidden button)
- [ ] Expired/revoked token mid-session
- [ ] Clock skew between app server and DB server
- [ ] Rate limit / abuse (same IP creating 1000 orders/min)
```

### 2.5 Business / Technical Constraints doc

```markdown
# Constraints

## Business constraints
- Budget: single Hetzner VPS (~$20-40/mo), no managed DB/cache service budget yet
- Team: solo developer — avoid architectures requiring 24/7 on-call rotation
- Timeline: MVP in 6 weeks

## Technical constraints
- Must integrate with existing WordPress site (regenxlabs.bio) via REST API
- Must support Vietnamese language UI and VND currency formatting
- Existing partner balance data lives in a legacy MySQL table — needs migration plan
- No existing CI/CD — must be built as part of this project
```

### 2.6 Data Privacy Requirements (Vietnam / consumer data context)

Checklist to actually go through — Vietnam's Personal Data Protection Decree (PDPD, Decree 13/2023/ND-CP) is the relevant law as of this writing:

```markdown
## Data privacy checklist (Vietnam PDPD context)

- [ ] Identify what counts as personal data you collect: name, phone, ID/passport
      number, address, payment info, health data (if clinic-related — this is
      "sensitive personal data" under PDPD and needs stricter handling + explicit
      consent), biometric data.
- [ ] Consent: do you have a clear consent mechanism before collecting data
      (checkbox at signup, not pre-ticked, in Vietnamese)?
- [ ] Purpose limitation: is data used only for the stated purpose (e.g. don't
      reuse visa applicant data for marketing without separate consent)?
- [ ] Data minimization: are you storing more fields than you actually use?
      (e.g. don't store full ID scans if you only need a verification flag)
- [ ] Storage location: PDPD has cross-border transfer requirements for certain
      data — if data leaves Vietnam (e.g. hosted on a non-VN cloud), check if
      an impact assessment / notification is required for the data category.
- [ ] Right to access/delete: can a user request their data be exported or
      deleted? Build a "data export" and "account deletion" admin action even
      if not automated for users yet.
- [ ] Breach notification: do you have a plan/contact for notifying authorities
      within required timeframe if there's a breach?
- [ ] Data retention: see Database Engineering §4.14 — define and enforce how
      long you keep data (e.g. visa case documents after case closes).
- [ ] Sensitive data at rest: encrypt ID numbers / passport numbers / health
      data at the column level (pgcrypto or application-level AES), not just
      relying on disk encryption.
- [ ] Third-party processors: if using PostHog Cloud, a payment gateway, SMS
      gateway — are those documented as data processors? Do their terms allow
      your data category?
- [ ] Minors: if any flow could involve users under 16 (e.g. family visa cases
      naming children), apply extra care — PDPD treats children's data as
      requiring parental/guardian consent.

Practical note: this checklist is not legal advice — for the visa consulting
and health-adjacent (peptide/clinic) business lines, get an actual legal
review of PDPD compliance before launch; this is the engineering-side
checklist to make that review easy, not a replacement for it.
```

---

## 03. Software Architecture

### 3.1 NestJS Modular Monolith folder structure

```
apps/api/
  src/
    main.ts
    app.module.ts
    common/                      # cross-cutting: guards, interceptors, decorators, filters
      guards/
        jwt-auth.guard.ts
        roles.guard.ts
      interceptors/
        logging.interceptor.ts
        transform-response.interceptor.ts
      filters/
        http-exception.filter.ts
      decorators/
        current-user.decorator.ts
        roles.decorator.ts
      pipes/
        zod-validation.pipe.ts
    config/
      configuration.ts
      validation.schema.ts        # Zod/Joi schema for env vars
    database/
      prisma.service.ts           # or typeorm data-source.ts
      migrations/
    modules/
      orders/
        orders.module.ts
        orders.controller.ts
        orders.service.ts
        dto/
          create-order.dto.ts
          order-response.dto.ts
        domain/
          order.entity.ts          # domain object, not the Prisma model directly
          order-status.state-machine.ts
        repositories/
          orders.repository.ts     # wraps Prisma/TypeORM, isolates persistence
        orders.service.spec.ts
      partners/
        ...same shape
      balances/
        ...same shape
      visa-cases/
        ...same shape
      auth/
      notifications/
      jobs/                        # BullMQ processors
        processors/
          email.processor.ts
        queues/
          email.queue.ts
  test/
    e2e/
```

Rule: each business domain (orders, partners, balances, visa-cases) is its own Nest module with its own controller/service/repository/dto. Modules communicate through exported providers, never by reaching into another module's internals or importing its repository directly from a controller.

### 3.2 Separation of Concerns and SOLID in NestJS

- **Controller**: HTTP concerns only (routing, status codes, param parsing). No business logic.
- **Service**: business logic/orchestration. Calls repository, domain logic, other services.
- **Repository**: persistence only. Wraps Prisma/TypeORM calls. Returns domain-shaped data, not raw DB rows when avoidable.
- **Domain class/state machine**: pure logic, no framework dependency, fully unit-testable without DB/HTTP.

Example applying SRP + DIP:

```ts
// orders.repository.ts
@Injectable()
export class OrdersRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string) {
    return this.prisma.order.findUnique({ where: { id }, include: { items: true } })
  }

  async updateStatus(id: string, status: OrderStatus, tx?: Prisma.TransactionClient) {
    const client = tx ?? this.prisma
    return client.order.update({ where: { id }, data: { status } })
  }
}

// orders.service.ts
@Injectable()
export class OrdersService {
  constructor(
    private readonly ordersRepo: OrdersRepository,
    private readonly inventoryService: InventoryService, // depends on abstraction (injected), not concretion
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async cancelOrder(orderId: string) {
    const order = await this.ordersRepo.findById(orderId)
    if (!order) throw new NotFoundException('Order not found')

    const transition = OrderStateMachine.canTransition(order.status, 'CANCELLED')
    if (!transition.allowed) {
      throw new ConflictException({ code: 'ORDER_NOT_CANCELLABLE', allowed: transition.allowedFrom })
    }

    await this.ordersRepo.updateStatus(orderId, 'CANCELLED')
    await this.inventoryService.releaseReservation(orderId)
    this.eventEmitter.emit('order.cancelled', { orderId })
  }
}
```

This gives: Single Responsibility (each class one job), Open/Closed (add new transitions without touching callers), Liskov/Interface Segregation (depend on `InventoryService`'s public interface, swap implementation in tests), Dependency Inversion (NestJS DI container wires concrete classes, service code depends on injected abstractions).

### 3.3 Dependency Injection patterns in NestJS

- Constructor injection is default and preferred — explicit, testable.
- Use custom providers for interfaces/swappable implementations:

```ts
// payment.module.ts
export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY')

@Module({
  providers: [
    {
      provide: PAYMENT_GATEWAY,
      useClass: process.env.NODE_ENV === 'test' ? MockPaymentGateway : StripeLikePaymentGateway,
    },
  ],
  exports: [PAYMENT_GATEWAY],
})
export class PaymentModule {}

// usage
constructor(@Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGatewayInterface) {}
```

- Use `forwardRef()` only as a last resort for circular module deps — treat it as a code smell suggesting a missing shared module.
- Scope: default singleton providers; use `Scope.REQUEST` only when you truly need per-request state (e.g. request-scoped tenant context) — it has a performance cost (new instance per request breaks DI caching).

### 3.4 Domain Modeling approach

1. List the core nouns from the Business Rules doc (Order, Partner, Balance, Transaction, VisaCase, Document).
2. For each, identify: identity (how is it uniquely referenced), lifecycle (what statuses/states), invariants (rules that must always hold — e.g. "balance.available = balance.total - balance.reserved").
3. Draw aggregate boundaries: what must be updated together in one transaction? (e.g. Balance + LedgerEntry are one aggregate — never update balance without writing a ledger row in the same transaction.)
4. Keep domain objects free of persistence-framework leakage where practical — e.g. a `OrderStateMachine` class with no Prisma import, unit-testable with plain Jest.

### 3.5 When to introduce Clean/Hexagonal/DDD concretely

Default: **don't** start with full Clean Architecture/DDD ceremony for a solo dev — the modular monolith structure in §3.1 (controller -> service -> repository -> domain) already gives 90% of the benefit with far less boilerplate.

Introduce it incrementally, per-module, when:
- A module's business logic is complex enough that tests are awkward to write without mocking half the DB (signal: service tests need 10+ mocked repository calls) → extract a pure domain layer (entities + domain services with no NestJS/Prisma imports), inject repositories via interfaces (ports), keep Prisma-specific code in an adapter class implementing that interface. This is the core Hexagonal move: **ports** (interfaces the domain defines) and **adapters** (framework-specific implementations).
- You need to swap a critical integration (e.g. move from one payment gateway to another) without wanting to touch business logic → define a port (interface) for it first, even before you need the second implementation.
- A domain has true DDD-worthy complexity (visa case workflow with many state transitions, business rules, and audit requirements qualifies) → apply DDD tactical patterns there specifically: Entity (has identity, e.g. `VisaCase`), Value Object (no identity, immutable, e.g. `Money`, `DocumentRequirement`), Aggregate Root (enforces invariants across the cluster, e.g. `VisaCase` is the aggregate root for its `Document[]`), Domain Events (e.g. `CaseStatusChanged` emitted for other modules to react to via `EventEmitter2` or a BullMQ job).

Concrete minimal DDD example for balances (a real recurring need here):

```ts
// domain/money.vo.ts — Value Object
export class Money {
  private constructor(private readonly amountMinorUnits: bigint, readonly currency: string) {}
  static fromVnd(amount: number) { return new Money(BigInt(Math.round(amount)), 'VND') }
  add(other: Money): Money {
    if (other.currency !== this.currency) throw new Error('Currency mismatch')
    return new Money(this.amountMinorUnits + other.amountMinorUnits, this.currency)
  }
  isNegative() { return this.amountMinorUnits < 0n }
  toNumber() { return Number(this.amountMinorUnits) }
}
```

Use `bigint`/minor-units for money, never floating point — see §4.15 for the full ledger pattern.

### 3.6 Architecture Decision Records (ADR)

Template, `docs/adr/0001-choose-orm.md`:

```markdown
# ADR 0001: Use Prisma as primary ORM

## Status
Accepted

## Context
Need an ORM for NestJS + PostgreSQL. Team is solo, prioritizes type-safety
and migration ergonomics over maximum flexibility. Evaluated Prisma vs TypeORM.

## Decision
Use Prisma.

## Rationale
- Generated types reduce runtime errors vs TypeORM's decorator-based entities
- `prisma migrate dev` workflow is simpler to reason about solo than
  TypeORM's migration generation, which has more footguns with schema drift
- Prisma Client's query API is more discoverable via autocomplete

## Consequences
- Raw SQL / complex queries (window functions, recursive CTEs) need
  `$queryRaw` — slightly more friction than TypeORM's QueryBuilder for
  very complex queries
- Must re-run `prisma generate` after every schema change in CI and locally
- Multi-schema / multi-tenant-per-schema patterns are more awkward in
  Prisma than TypeORM — revisit this ADR if the ERP product goes
  schema-per-tenant

## Alternatives considered
- TypeORM: more flexible query builder, Active Record option, but weaker
  type inference and historically more migration foot-guns
- Kysely (query builder, not full ORM): more control, less magic, but
  more boilerplate for a solo dev shipping fast
```

Write an ADR whenever you pick between two credible technical options, not for routine implementation decisions. Number them sequentially, never delete — mark superseded ADRs as `Status: Superseded by ADR-00XX`.

### 3.7 State machine implementation (order/visa-case status)

Simple enum + guard pattern (no extra library needed, sufficient for most cases):

```ts
// domain/order-status.state-machine.ts
export type OrderStatus =
  | 'PENDING_PAYMENT' | 'PAID' | 'RESERVED' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED' | 'REFUNDED'

const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING_PAYMENT: ['PAID', 'CANCELLED'],
  PAID:            ['RESERVED', 'REFUNDED'],
  RESERVED:        ['SHIPPED', 'CANCELLED'],
  SHIPPED:         ['DELIVERED'],
  DELIVERED:       ['REFUNDED'],
  CANCELLED:       [],
  REFUNDED:        [],
}

export class OrderStateMachine {
  static canTransition(from: OrderStatus, to: OrderStatus): { allowed: boolean; allowedFrom: OrderStatus[] } {
    const allowedTargets = TRANSITIONS[from] ?? []
    return { allowed: allowedTargets.includes(to), allowedFrom: allowedTargets }
  }

  static assertTransition(from: OrderStatus, to: OrderStatus) {
    const result = this.canTransition(from, to)
    if (!result.allowed) {
      throw new ConflictException({
        code: 'INVALID_STATE_TRANSITION',
        message: `Cannot transition from ${from} to ${to}`,
        allowedTransitions: result.allowedFrom,
      })
    }
  }
}
```

For genuinely complex workflows (many states, side effects per transition, needs visualization), use **xstate**:

```bash
npm install xstate
```
```ts
import { createMachine } from 'xstate'

export const visaCaseMachine = createMachine({
  id: 'visaCase',
  initial: 'documentsPending',
  states: {
    documentsPending: { on: { DOCS_COMPLETE: 'readyForReview' } },
    readyForReview:   { on: { APPROVE: 'interviewScheduled', REJECT: 'documentsPending' } },
    interviewScheduled: { on: { PASS: 'approved', FAIL: 'rejected' } },
    approved: { type: 'final' },
    rejected: { type: 'final' },
  },
})
```
Use xstate when you need guards with contextual data, parallel states, or want visual diagrams generated from the machine (xstate has a visualizer). For a solo dev, the enum+guard pattern in most modules is enough — reach for xstate only for the one or two genuinely complex workflows (visa case status is a good candidate).

Always persist status transitions to an audit log table (see §4.13) regardless of which pattern you use.

---

## 04. Database Engineering

### 4.1 Practical ERD design

1. Start from the Business Rules + Domain Modeling nouns (§3.4).
2. For each entity, list columns with types, then relationships (1:1, 1:N, N:M).
3. Draw it — use dbdiagram.io (free, text-based DSL, exports SQL) or Prisma's schema file itself doubles as an ERD source of truth:

```prisma
model Order {
  id          String   @id @default(cuid())
  partnerId   String
  partner     Partner  @relation(fields: [partnerId], references: [id])
  status      OrderStatus
  totalMinor  BigInt   // store money as minor units (VND has no decimals, but keep pattern consistent)
  items       OrderItem[]
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
  deletedAt   DateTime? // soft delete

  @@index([partnerId, status])
  @@index([createdAt])
}
```

4. Generate an actual diagram from the Prisma schema for documentation: `npx prisma-erd-generator` or use `prisma-dbml-generator` to get dbdiagram.io-compatible DBML.

### 4.2 Normalization rules of thumb

- Default to 3NF (no transitive dependencies, every non-key column depends on the whole key).
- Denormalize deliberately, not accidentally, when: a read-heavy reporting query needs a value frequently joined (e.g. store `order.customerNameSnapshot` for historical invoices so renaming a customer doesn't change past invoices — this is correctness, not just performance).
- Never denormalize money/balance fields without the ledger pattern (§4.15) backing them — a denormalized `balance` column must always be derivable by summing its ledger, or it will drift.
- Use a join table for true N:M (`OrderItem` is really `Order`-`Product` N:M with extra attributes like quantity/price-at-time-of-order — always snapshot price-at-time-of-order, don't just FK to current product price).

### 4.3 Indexes and composite indexes

Rules:
- Index foreign keys used in joins/filters (Prisma does NOT auto-index FK columns beyond the implicit one needed for the relation in some setups — verify with `\d tablename` in psql).
- Composite index column order matters: put the equality-filtered column first, range/sort column last. E.g. for `WHERE partnerId = ? AND createdAt > ?`, index as `(partnerId, createdAt)`.
- Partial indexes for soft-delete-heavy tables: `CREATE INDEX idx_orders_active ON orders (partner_id) WHERE deleted_at IS NULL;` — keeps the index small and fast for the common "active records" query.
- Avoid over-indexing: every index slows down writes. Add indexes driven by actual slow queries found via EXPLAIN ANALYZE (§4.4), not speculatively.

Prisma syntax:
```prisma
@@index([partnerId, createdAt])
@@index([deletedAt], map: "idx_orders_deleted_at")
```

For a true partial index (Prisma doesn't support `WHERE` clauses in `@@index` as of common versions), add it via a raw migration SQL file after `prisma migrate dev --create-only`.

### 4.4 EXPLAIN ANALYZE — how to run and read it

```sql
EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)
SELECT * FROM orders WHERE partner_id = 'abc' AND created_at > now() - interval '30 days';
```

What to look for:
- **Seq Scan** on a large table where you expected an index → missing/unused index, or the planner thinks the table is small enough (check with `ANALYZE tablename;` to refresh statistics first).
- **actual time=X..Y** — Y is the key number (total time for that node including children). Compare against `rows=` estimate vs actual rows — a big mismatch means stale statistics (`ANALYZE` the table) or a bad index.
- **Buffers: shared hit=X read=Y** — `read` means disk I/O (slow), `hit` means cache (fast). High `read` on a hot-path query means either the DB needs more `shared_buffers`/RAM, or the query is scanning more than it needs.
- **Nested Loop** vs **Hash Join** vs **Merge Join** — Nested Loop is fine for small row counts on one side; if you see Nested Loop over large row counts, that's a red flag (missing index on the join column usually).

Quick command to spot slow queries in production (requires `pg_stat_statements` extension):
```sql
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
SELECT query, calls, mean_exec_time, total_exec_time
FROM pg_stat_statements
ORDER BY mean_exec_time DESC
LIMIT 20;
```

### 4.5 DB transactions in NestJS + Prisma

```ts
async transferBetweenPartners(fromId: string, toId: string, amountMinor: bigint) {
  return this.prisma.$transaction(async (tx) => {
    const from = await tx.balance.update({
      where: { partnerId: fromId },
      data: { amountMinor: { decrement: amountMinor } },
    })
    if (from.amountMinor < 0n && !from.allowNegative) {
      throw new ConflictException('Insufficient balance') // throwing rolls back the whole tx
    }
    await tx.balance.update({
      where: { partnerId: toId },
      data: { amountMinor: { increment: amountMinor } },
    })
    await tx.ledgerEntry.createMany({
      data: [
        { partnerId: fromId, amountMinor: -amountMinor, type: 'TRANSFER_OUT' },
        { partnerId: toId, amountMinor: amountMinor, type: 'TRANSFER_IN' },
      ],
    })
  }, {
    isolationLevel: Prisma.TransactionIsolationLevel.Serializable, // see §4.6
    maxWait: 5000,
    timeout: 10000,
  })
}
```

TypeORM equivalent (QueryRunner pattern, more verbose but gives manual control):
```ts
const queryRunner = this.dataSource.createQueryRunner()
await queryRunner.connect()
await queryRunner.startTransaction('SERIALIZABLE')
try {
  // ... queryRunner.manager.save(...) calls
  await queryRunner.commitTransaction()
} catch (err) {
  await queryRunner.rollbackTransaction()
  throw err
} finally {
  await queryRunner.release()
}
```

### 4.6 Isolation levels — when to use each

- **Read Committed** (Postgres default): each statement sees a snapshot as of its own start. Fine for most CRUD where you don't read-then-write the same row within one transaction based on a business invariant. Cheapest, use as default.
- **Repeatable Read**: whole transaction sees one consistent snapshot. Use when you read a value, compute something, then write back based on that read, and concurrent writes to unrelated rows are fine but you need your own transaction's view to stay consistent (e.g. generating a report that joins several tables and must be internally consistent).
- **Serializable**: strictest; Postgres implements it as "as if transactions ran one at a time," detecting conflicts and aborting one side with a serialization error you must retry. **Use for money/balance movements and inventory reservation** — anywhere a race condition could cause a double-spend or overselling. Must implement retry logic (see below) since Postgres will throw `40001` serialization failures under contention.

```ts
async function withSerializableRetry<T>(fn: () => Promise<T>, maxRetries = 3): Promise<T> {
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      return await fn()
    } catch (err: any) {
      if (err.code === 'P2034' /* Prisma serialization conflict */ && attempt < maxRetries - 1) {
        await new Promise((r) => setTimeout(r, 50 * (attempt + 1)))
        continue
      }
      throw err
    }
  }
  throw new Error('Unreachable')
}
```

### 4.7 Optimistic vs pessimistic locking

**Optimistic locking** (version column) — good default, no held DB locks, works well for low-contention edits (e.g. admin editing an order):
```prisma
model Order {
  id      String @id
  status  OrderStatus
  version Int    @default(0)
}
```
```ts
const result = await prisma.order.updateMany({
  where: { id: orderId, version: currentVersion },
  data: { status: 'SHIPPED', version: { increment: 1 } },
})
if (result.count === 0) throw new ConflictException('Order was modified concurrently, please retry')
```

**Pessimistic locking** (`SELECT ... FOR UPDATE`) — use for high-contention hot rows where you want to serialize access rather than fail-and-retry (e.g. decrementing the last unit of popular inventory, or balance row during a payout job):
```ts
await prisma.$transaction(async (tx) => {
  const balance = await tx.$queryRaw`
    SELECT * FROM balances WHERE partner_id = ${partnerId} FOR UPDATE
  `
  // safe to read-then-write; row is locked until transaction ends
  await tx.balance.update({ where: { partnerId }, data: { amountMinor: { decrement: amount } } })
})
```
Rule of thumb: optimistic for user-facing edits with retry-on-conflict UX; pessimistic (`FOR UPDATE`) for balance/inventory rows touched by background jobs and payment webhooks where you'd rather wait briefly than fail the whole flow.

### 4.8 Handling deadlocks

- Always acquire locks/rows in a **consistent order** across the codebase (e.g. always lock `fromBalance` before `toBalance` sorted by ID, not by transfer direction) — this is the #1 deadlock prevention technique.
- Keep transactions short — don't call external APIs (payment gateway, email) inside a DB transaction; do the DB work, commit, then call external services, or use the Outbox pattern (write an "event to send" row in the same transaction, process it async via BullMQ).
- Catch Postgres deadlock error code `40P01` and retry with backoff, same pattern as §4.6.
- Monitor `pg_locks` in production: `SELECT * FROM pg_locks WHERE NOT granted;` to see blocked queries live.

### 4.9 Connection pooling (PgBouncer vs built-in)

For a single-VPS solo-dev deployment:
- Prisma/TypeORM maintain their own connection pool (`connection_limit` in Prisma's datasource URL). Start here — simplest.
```
DATABASE_URL="postgresql://user:pass@localhost:5432/db?connection_limit=10&pool_timeout=20"
```
- Add **PgBouncer** when you run multiple app instances/containers (horizontal scaling) or serverless-style functions that each open connections — Postgres has a hard max_connections (default 100), and each NestJS instance's pool multiplies against that.
```yaml
# docker-compose.yml snippet
pgbouncer:
  image: edoburu/pgbouncer
  environment:
    - DATABASE_URL=postgres://user:pass@postgres:5432/db
    - POOL_MODE=transaction
    - MAX_CLIENT_CONN=200
    - DEFAULT_POOL_SIZE=20
  ports:
    - "6432:6432"
```
Important with Prisma + PgBouncer in `transaction` pool mode: disable prepared statement caching via `?pgbouncer=true` in the connection string, since PgBouncer transaction mode doesn't support session-level prepared statements the same way:
```
DATABASE_URL="postgresql://user:pass@pgbouncer:6432/db?pgbouncer=true"
```

### 4.10 Safe migrations (Prisma Migrate workflow)

```bash
# Local development
npx prisma migrate dev --name add_partner_balance_table

# Review the generated SQL in prisma/migrations/<timestamp>_.../migration.sql before committing

# CI/Production — never use `migrate dev` in prod (it can prompt / reset in some cases)
npx prisma migrate deploy
```

Safe migration rules:
- Adding a nullable column: always safe, no lock concerns.
- Adding a NOT NULL column to an existing table: do it in two steps — (1) add nullable + backfill via script, (2) add NOT NULL constraint in a follow-up migration once backfilled. A single-step `ADD COLUMN ... NOT NULL` on a large table takes a long lock in older Postgres; Postgres 11+ handles constant-default NOT NULL adds cheaply, but a backfill-based default still rewrites the table.
- Renaming a column: Prisma's diff will DROP+ADD by default which loses data — always hand-edit the migration SQL to use `ALTER TABLE ... RENAME COLUMN` instead, or use `prisma migrate dev --create-only` to edit before applying.
- Adding an index on a large table in production: use `CREATE INDEX CONCURRENTLY` (not wrapped in a transaction — edit the generated migration to remove the transaction wrapper Prisma adds, since `CONCURRENTLY` cannot run inside one).
- Always test migrations against a copy of production data size/shape before running on prod, when feasible.
- Keep migrations forward-only; write a new migration to undo rather than editing history once deployed.

### 4.11 Soft delete

```prisma
model Order {
  // ...
  deletedAt DateTime?
}
```
Enforce via a Prisma middleware (or extension in newer Prisma versions) so every query filters it automatically:
```ts
prisma.$use(async (params, next) => {
  if (params.model === 'Order') {
    if (params.action === 'findUnique' || params.action === 'findFirst') {
      params.action = 'findFirst'
      params.args.where = { ...params.args.where, deletedAt: null }
    }
    if (params.action === 'findMany') {
      params.args.where = { ...params.args.where, deletedAt: null }
    }
    if (params.action === 'delete') {
      params.action = 'update'
      params.args.data = { deletedAt: new Date() }
    }
  }
  return next(params)
})
```
Caveat: unique constraints need a partial unique index excluding soft-deleted rows if you want to allow re-creating a record with the same natural key after "deletion": `CREATE UNIQUE INDEX ... ON orders(order_number) WHERE deleted_at IS NULL;`

### 4.12 Audit trail

Two approaches:

**Application-level** (recommended default — easier to make rich/structured):
```prisma
model AuditLog {
  id         String   @id @default(cuid())
  entityType String   // "Order", "VisaCase"
  entityId   String
  action     String   // "STATUS_CHANGED", "UPDATED"
  actorId    String?  // user who did it, null for system
  before     Json?
  after      Json?
  createdAt  DateTime @default(now())

  @@index([entityType, entityId])
}
```
Write it inside the same DB transaction as the change it records, via an interceptor or explicit service call — never fire-and-forget outside the transaction, or you can lose audit entries on partial failure.

**Trigger-based** (use when you need guaranteed capture even for direct DB access / admin tools bypassing the app):
```sql
CREATE OR REPLACE FUNCTION log_order_changes() RETURNS trigger AS $$
BEGIN
  INSERT INTO audit_log(entity_type, entity_id, action, before, after, created_at)
  VALUES ('Order', NEW.id, 'UPDATED', to_jsonb(OLD), to_jsonb(NEW), now());
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER order_audit_trigger
AFTER UPDATE ON orders
FOR EACH ROW EXECUTE FUNCTION log_order_changes();
```
Use trigger-based for tables where compliance/legal requires tamper-evidence independent of application code (financial ledgers, visa case status).

### 4.13 Data retention policy implementation

```markdown
# Retention policy (example)
- Order records: retain indefinitely (financial/tax record requirement in VN, typically 10 years for accounting records)
- Visa case documents (scans): retain 2 years after case closure, then purge document files (keep case metadata/status history)
- Audit logs: retain 3 years
- Analytics events (PostHog): default PostHog retention settings, or self-managed if self-hosted
- Soft-deleted user accounts: hard-delete PII after 90 days unless legal hold
```

Implement via a scheduled BullMQ job:
```ts
@Processor('data-retention')
export class DataRetentionProcessor {
  @Process('purge-expired-documents')
  async purgeExpiredDocuments() {
    const cutoff = new Date(Date.now() - 2 * 365 * 24 * 60 * 60 * 1000)
    const expiredCases = await this.prisma.visaCase.findMany({
      where: { closedAt: { lt: cutoff }, documentsPurgedAt: null },
    })
    for (const c of expiredCases) {
      await this.storageService.deleteDocuments(c.id) // delete actual files from S3/disk
      await this.prisma.visaCase.update({ where: { id: c.id }, data: { documentsPurgedAt: new Date() } })
    }
  }
}
```
Schedule with a repeatable BullMQ job (`queue.add(name, data, { repeat: { cron: '0 3 * * *' } })`) rather than a raw cron file, so it's observable/retryable through the same job infra as everything else.

### 4.14 Balance / ledger table design (RegenX Labs partner balances pattern)

Core principle: **never store balance as the only source of truth — always derive it from an append-only ledger, and update both atomically in one transaction.**

```prisma
model PartnerBalance {
  partnerId     String   @id
  amountMinor   BigInt   @default(0)   // cached/denormalized current balance, in minor units (e.g. VND has no subunit, so this is just VND; use cents-equivalent for currencies with decimals)
  currency      String   @default("VND")
  updatedAt     DateTime @updatedAt
  version       Int      @default(0)   // optimistic lock for concurrent adjustments
}

model LedgerEntry {
  id           String   @id @default(cuid())
  partnerId    String
  amountMinor  BigInt            // positive = credit, negative = debit
  type         LedgerEntryType   // PAYOUT, SALE_COMMISSION, REFUND, ADJUSTMENT, TRANSFER_IN, TRANSFER_OUT
  referenceId  String?           // e.g. orderId this entry relates to
  balanceAfter BigInt            // snapshot of balance after this entry, for audit/reconciliation
  createdAt    DateTime @default(now())
  createdBy    String?           // userId or "system"

  @@index([partnerId, createdAt])
  @@index([referenceId])
}
```

Atomic update pattern (always both tables in one transaction, pessimistic lock on the balance row to prevent lost updates under concurrency):

```ts
async recordLedgerEntry(partnerId: string, amountMinor: bigint, type: LedgerEntryType, referenceId?: string) {
  return this.prisma.$transaction(async (tx) => {
    // Lock the balance row for the duration of this transaction
    await tx.$executeRaw`SELECT * FROM "PartnerBalance" WHERE "partnerId" = ${partnerId} FOR UPDATE`

    const current = await tx.partnerBalance.findUniqueOrThrow({ where: { partnerId } })
    const newBalance = current.amountMinor + amountMinor

    if (newBalance < 0n) {
      const partner = await tx.partner.findUniqueOrThrow({ where: { id: partnerId } })
      if (!partner.allowNegativeBalance) {
        throw new ConflictException({ code: 'INSUFFICIENT_BALANCE', available: current.amountMinor.toString() })
      }
    }

    await tx.partnerBalance.update({
      where: { partnerId },
      data: { amountMinor: newBalance, version: { increment: 1 } },
    })

    await tx.ledgerEntry.create({
      data: { partnerId, amountMinor, type, referenceId, balanceAfter: newBalance },
    })

    return newBalance
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
}
```

Reconciliation job (run periodically, e.g. nightly BullMQ job) to catch drift between cached balance and ledger sum — this is your safety net:
```ts
async reconcilePartnerBalance(partnerId: string) {
  const sum = await this.prisma.ledgerEntry.aggregate({
    where: { partnerId },
    _sum: { amountMinor: true },
  })
  const cached = await this.prisma.partnerBalance.findUniqueOrThrow({ where: { partnerId } })
  if (sum._sum.amountMinor !== cached.amountMinor) {
    // Alert immediately — this should never happen if the transaction pattern above is followed everywhere
    this.alertService.critical(`Balance drift for partner ${partnerId}: cached=${cached.amountMinor} ledger_sum=${sum._sum.amountMinor}`)
  }
}
```
Never let any code path update `PartnerBalance.amountMinor` without writing a corresponding `LedgerEntry` in the same DB transaction — enforce this via code review discipline and the reconciliation job as a backstop, since Postgres can't easily enforce "two tables updated together" as a constraint.

---

## 05. API Design & Integration

### 5.1 REST conventions for NestJS

- Resources are nouns, plural: `/orders`, `/partners/:id/balances`, not `/getOrder` or `/order/create`.
- Nest controller mapping:
```ts
@Controller('orders')
export class OrdersController {
  @Get()           findAll(@Query() query: ListOrdersDto) {}        // 200
  @Get(':id')      findOne(@Param('id') id: string) {}              // 200 or 404
  @Post()          create(@Body() dto: CreateOrderDto) {}           // 201
  @Patch(':id')    update(@Param('id') id: string, @Body() dto: UpdateOrderDto) {} // 200
  @Delete(':id')   remove(@Param('id') id: string) {}                // 204
}
```
- Status codes: 200 (ok, includes successful GET/PATCH), 201 (created, return `Location` header + created resource), 204 (no content, e.g. DELETE), 400 (malformed request/validation), 401 (not authenticated), 403 (authenticated but not authorized), 404 (not found), 409 (conflict — state machine violation, duplicate), 422 (semantically invalid — e.g. missing required documents), 429 (rate limited), 500 (unexpected server error — should be rare and logged).
- Nested resources only one level deep in general (`/partners/:id/balances`, not `/partners/:id/orders/:orderId/items/:itemId`) — prefer flat resources with filters (`/order-items?orderId=X`) beyond one level.

### 5.2 DTO + validation setup (class-validator and Zod)

**class-validator** (idiomatic NestJS, integrates with `ValidationPipe` globally):
```bash
npm install class-validator class-transformer
```
```ts
export class CreateOrderDto {
  @IsString() @IsNotEmpty()
  partnerId: string

  @IsArray() @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => OrderItemDto)
  items: OrderItemDto[]

  @IsOptional() @IsString()
  notes?: string
}
```
```ts
// main.ts
app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
```

**Zod** (preferred if sharing validation schemas between Next.js frontend and NestJS backend in a monorepo — single source of truth):
```bash
npm install zod nestjs-zod
```
```ts
import { z } from 'zod'
import { createZodDto } from 'nestjs-zod'

export const CreateOrderSchema = z.object({
  partnerId: z.string().cuid(),
  items: z.array(z.object({ productId: z.string(), quantity: z.number().int().positive() })).min(1),
  notes: z.string().optional(),
})
export class CreateOrderDto extends createZodDto(CreateOrderSchema) {}
```
```ts
app.useGlobalPipes(new ZodValidationPipe())
```
Recommendation for this stack: use Zod and put shared schemas in a `packages/shared-schemas` workspace package so Next.js forms and NestJS DTOs validate identically — avoids drift between frontend/backend validation rules.

### 5.3 OpenAPI/Swagger generation

```bash
npm install @nestjs/swagger
```
```ts
// main.ts
const config = new DocumentBuilder()
  .setTitle('RegenX API').setVersion('1.0')
  .addBearerAuth()
  .build()
const document = SwaggerModule.createDocument(app, config)
SwaggerModule.setup('api/docs', app, document)
```
```ts
@ApiTags('orders')
@Controller('orders')
export class OrdersController {
  @ApiOperation({ summary: 'Create an order' })
  @ApiResponse({ status: 201, type: OrderResponseDto })
  @Post()
  create(@Body() dto: CreateOrderDto) {}
}
```
If using `nestjs-zod`, use `patchNestJsSwagger()` from that package so Zod DTOs generate correct Swagger schemas automatically.

### 5.4 Pagination, filtering, sorting

Standard query DTO:
```ts
export class ListOrdersDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20
  @IsOptional() @IsEnum(OrderStatus) status?: OrderStatus
  @IsOptional() @IsString() sortBy = 'createdAt'
  @IsOptional() @IsIn(['asc', 'desc']) sortOrder: 'asc' | 'desc' = 'desc'
}
```
```ts
async findAll(query: ListOrdersDto) {
  const { page, limit, status, sortBy, sortOrder } = query
  const [items, total] = await Promise.all([
    this.prisma.order.findMany({
      where: { status, deletedAt: null },
      orderBy: { [sortBy]: sortOrder },
      skip: (page - 1) * limit,
      take: limit,
    }),
    this.prisma.order.count({ where: { status, deletedAt: null } }),
  ])
  return { items, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } }
}
```
For very large tables, prefer **cursor-based pagination** (keyset pagination) over offset/skip — `skip` gets slower as it grows since Postgres still scans skipped rows:
```ts
async findAllCursor(cursor?: string, limit = 20) {
  return this.prisma.order.findMany({
    take: limit,
    skip: cursor ? 1 : 0,
    cursor: cursor ? { id: cursor } : undefined,
    orderBy: { id: 'asc' },
  })
}
```

### 5.5 Standard error response format

```json
{
  "statusCode": 409,
  "errorCode": "ORDER_NOT_CANCELLABLE",
  "message": "Cannot transition order from SHIPPED to CANCELLED",
  "details": { "allowedTransitions": ["DELIVERED"] },
  "timestamp": "2026-12-10T08:00:00.000Z",
  "path": "/orders/abc123/cancel"
}
```
Global exception filter:
```ts
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp()
    const response = ctx.getResponse()
    const request = ctx.getRequest()
    const status = exception instanceof HttpException ? exception.getStatus() : 500
    const exceptionResponse = exception instanceof HttpException ? exception.getResponse() : null

    response.status(status).json({
      statusCode: status,
      errorCode: (exceptionResponse as any)?.code ?? 'INTERNAL_ERROR',
      message: (exceptionResponse as any)?.message ?? 'Internal server error',
      details: (exceptionResponse as any)?.details ?? null,
      timestamp: new Date().toISOString(),
      path: request.url,
    })
  }
}
```

### 5.6 API versioning

URI versioning (simplest, most explicit, recommended default for this stack):
```ts
app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' })
// routes become /v1/orders
```
```ts
@Controller({ path: 'orders', version: '2' })
```
Header versioning (use only if you need versioning invisible in the URL, e.g. for a strict API-consumer contract):
```ts
app.enableVersioning({ type: VersioningType.HEADER, header: 'X-API-Version' })
```
Recommendation: URI versioning — simpler to debug, cache, and document in Swagger; header versioning adds an easy-to-miss implicit dependency.

### 5.7 Rate limiting

```bash
npm install @nestjs/throttler
```
```ts
// app.module.ts
ThrottlerModule.forRoot([{ ttl: 60000, limit: 100 }]) // 100 req/min default

// per-route override
@Throttle({ default: { limit: 5, ttl: 60000 } })
@Post('login')
login() {}
```
For distributed/multi-instance deployments, back the throttler storage with Redis (you already have Redis for BullMQ):
```bash
npm install @nest-lab/throttler-storage-redis ioredis
```
```ts
ThrottlerModule.forRootAsync({
  useFactory: () => ({
    throttlers: [{ ttl: 60000, limit: 100 }],
    storage: new ThrottlerStorageRedisService(new Redis(process.env.REDIS_URL)),
  }),
})
```

### 5.8 Idempotency keys for POST endpoints

```prisma
model IdempotencyKey {
  key          String   @id
  requestHash  String             // hash of request body, detect key reuse with different payload
  responseBody Json?
  statusCode   Int?
  status       String   @default("PROCESSING") // PROCESSING, COMPLETED
  createdAt    DateTime @default(now())

  @@index([createdAt]) // for TTL cleanup job
}
```
```ts
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  async intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest()
    const idempotencyKey = request.headers['idempotency-key']
    if (!idempotencyKey) return next.handle() // make it required for critical endpoints instead

    const requestHash = createHash('sha256').update(JSON.stringify(request.body)).digest('hex')
    const existing = await this.prisma.idempotencyKey.findUnique({ where: { key: idempotencyKey } })

    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new ConflictException('Idempotency key reused with different request payload')
      }
      if (existing.status === 'COMPLETED') {
        return of(new HttpResponse(existing.statusCode, existing.responseBody)) // short-circuit, return cached response
      }
      throw new ConflictException('Request with this idempotency key is already being processed')
    }

    await this.prisma.idempotencyKey.create({ data: { key: idempotencyKey, requestHash, status: 'PROCESSING' } })

    return next.handle().pipe(
      tap(async (responseBody) => {
        await this.prisma.idempotencyKey.update({
          where: { key: idempotencyKey },
          data: { status: 'COMPLETED', responseBody, statusCode: 200 },
        })
      }),
    )
  }
}
```
Apply to payment-triggering and order-creation endpoints specifically. Clean up old keys with a retention job (e.g. delete keys older than 24h) — same BullMQ scheduled-job pattern as §4.13.

### 5.9 Handling webhooks safely

```ts
@Post('webhooks/payment-provider')
async handleWebhook(@Req() req: RawBodyRequest<Request>, @Headers('x-signature') signature: string) {
  // 1. Verify signature using raw body (never use parsed/re-serialized JSON for signature checks)
  const expectedSignature = createHmac('sha256', process.env.WEBHOOK_SECRET!)
    .update(req.rawBody!)
    .digest('hex')
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature))) {
    throw new UnauthorizedException('Invalid webhook signature')
  }

  // 2. Dedupe by provider's event ID (store processed event IDs, same pattern as idempotency keys)
  const eventId = req.body.id
  const alreadyProcessed = await this.prisma.webhookEvent.findUnique({ where: { eventId } })
  if (alreadyProcessed) return { received: true } // ack without reprocessing

  await this.prisma.webhookEvent.create({ data: { eventId, payload: req.body, status: 'RECEIVED' } })

  // 3. Enqueue for async processing — never do heavy business logic synchronously in the webhook handler;
  //    ack fast (<5s, most providers retry/time out around there) and process via BullMQ
  await this.webhookQueue.add('process-payment-webhook', { eventId })

  return { received: true }
}
```
To enable raw body access in NestJS:
```ts
const app = await NestFactory.create(AppModule, { rawBody: true })
```
```ts
@Post('webhooks/payment-provider')
handleWebhook(@Req() req: RawBodyRequest<Request>) { /* req.rawBody available */ }
```
Ordering: if event order matters (e.g. "payment succeeded" must process before "refund issued" for the same order), use a BullMQ queue with a single worker concurrency **per order ID** (e.g. group jobs by a job-id prefix or use a per-entity lock) rather than assuming provider delivery order — webhook providers do not guarantee ordering.

### 5.10 Timeout + retry with exponential backoff and jitter

```bash
npm install p-retry
```
```ts
import pRetry from 'p-retry'

async function callExternalApiWithRetry(fn: () => Promise<any>) {
  return pRetry(fn, {
    retries: 3,
    minTimeout: 200,
    maxTimeout: 5000,
    randomize: true, // adds jitter automatically
    onFailedAttempt: (error) => {
      this.logger.warn(`Attempt ${error.attemptNumber} failed: ${error.message}. Retries left: ${error.retriesLeft}`)
    },
  })
}
```
Combine with a timeout per attempt (axios example):
```ts
const response = await axios.get(url, { timeout: 5000 })
```
For BullMQ job retries (built-in, prefer this over manual retry loops for anything already going through a queue):
```ts
await queue.add('send-sms', data, {
  attempts: 5,
  backoff: { type: 'exponential', delay: 1000 }, // 1s, 2s, 4s, 8s, 16s
})
```

### 5.11 Contract testing

- **OpenAPI-based** (lower effort, good default for a solo dev): generate the OpenAPI spec from NestJS Swagger decorators (§5.3), then validate actual responses against it in e2e tests using a library like `jest-openapi` or `openapi-response-validator`. Also generate a typed client for the Next.js frontend from the same spec (`openapi-typescript` + `openapi-fetch`) so frontend/backend can't silently drift.
```bash
npm install -D openapi-typescript
npx openapi-typescript http://localhost:3000/api/docs-json -o apps/web/src/types/api.d.ts
```
- **Pact** (consumer-driven contract testing): adopt only if/when there are multiple independent consumers of your API (e.g. a separate mobile app team, third-party integrators) where you need the consumer's expectations to break the provider's CI if violated. For a solo dev with one frontend in the same monorepo, OpenAPI-based contract checks are sufficient — Pact's broker infrastructure is overhead not justified until there are genuinely separate teams/consumers.

### 5.12 Circuit breaker and API gateway

**Circuit breaker** — introduce when calling an external dependency that can degrade (payment gateway, SMS provider, third-party visa-status API) and you want to fail fast instead of piling up slow/timing-out requests:
```bash
npm install opossum
```
```ts
import CircuitBreaker from 'opossum'

const breaker = new CircuitBreaker(callPaymentGateway, {
  timeout: 5000,            // if function takes longer than this, trigger a failure
  errorThresholdPercentage: 50,
  resetTimeout: 30000,      // after opening, wait this long before trying again (half-open)
})
breaker.fallback(() => ({ status: 'UNAVAILABLE', message: 'Payment provider temporarily unavailable' }))
breaker.on('open', () => this.logger.error('Circuit breaker OPEN for payment gateway'))

const result = await breaker.fire(orderId, amount)
```
Use for any external dependency on the critical path of a user-facing request. Don't bother for internal module-to-module calls within the same monolith — there's no network partition risk there.

**API gateway** — for this stack (single NestJS monolith behind Nginx on one VPS), Nginx itself is your gateway: it terminates TLS, can do basic rate limiting/IP allowlisting, and routes to the Next.js and NestJS containers. Consider a dedicated API gateway (Kong, or NestJS's own gateway pattern) only once you split into multiple backend services that need centralized auth/rate-limiting/routing — premature for a modular monolith on one server. Minimal Nginx config pattern for this setup:
```nginx
server {
  listen 443 ssl;
  server_name api.example.com;

  location /v1/ {
    proxy_pass http://nestjs-app:3000/v1/;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header Host $host;
  }

  location / {
    proxy_pass http://nextjs-app:3001;
  }

  limit_req zone=api_limit burst=20 nodelay;
}
```
