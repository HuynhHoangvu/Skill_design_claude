# Design Questions, Design Patterns, Reference Architecture

## Questions to ask when designing any feature

| Situation | Related knowledge |
|---|---|
| User clicks a button twice | Idempotency |
| Two users update the same data at once | Concurrency Control |
| Server dies mid-write | Transaction, Durability |
| DB write succeeds but event publish fails | Transactional Outbox |
| Third-party API doesn't respond | Timeout, Retry |
| Webhook sent multiple times | Deduplication |
| Webhook arrives out of order | Event Ordering |
| User accesses another user's data | Resource Authorization |
| Database accidentally deleted | Backup, Recovery |
| New deployment fails | Rollback |
| Redis goes down | Fallback Strategy |
| Queue backs up | Backpressure, Monitoring |
| Traffic grows 10x | Capacity Planning |
| One query slows down the whole system | Query Optimization |
| Cached data becomes stale/wrong | Cache Invalidation |
| Server runs out of RAM or disk | Resource Monitoring |
| Customer requests edit history | Audit Trail |
| New SaaS customer onboarded | Multi-tenancy |
| New developer takes over the project | Documentation |
| Server cost spikes unexpectedly | Cost Monitoring |
| New feature breaks an old one | Regression Testing |
| User loses connection mid-payment | State Recovery, Reconciliation |
| New schema incompatible with old version | Backward-compatible Migration |
| System fails silently, nobody notices | Alerting, Observability |

If most of these can be answered before implementation starts, that's a sign of solid system design thinking.

## Design patterns worth knowing (Full-stack Product Engineer priority)

Repository (data access abstraction, when it pays off) · Factory (type-based object creation) · Strategy (swap algorithm/payment method) · Adapter (integrate multiple providers) · Facade (simplify complex subsystem) · Observer (react to events) · Dependency Injection · State Machine (order/profile status) · Specification (organize business conditions) · Chain of Responsibility (multi-step workflow) · Unit of Work (transaction scope) · Cache-aside · Transactional Outbox · Saga (distributed transactions) · Circuit Breaker · Retry · Bulkhead · CQRS · Strangler Fig (incrementally replace legacy systems) · Inbox Pattern (incoming event control).

Reference: Microsoft Cloud Design Patterns (learn.microsoft.com/azure/architecture/patterns) for problem/application/trade-off detail per pattern.

## Reference architecture for a new ERP/SaaS/e-commerce project (familiar stack)

| Component | Suggested tech |
|---|---|
| Frontend | Next.js, TypeScript |
| Backend | NestJS |
| Database | PostgreSQL |
| ORM | Prisma or TypeORM |
| Cache | Redis |
| Background Jobs | BullMQ |
| Validation | Zod or class-validator |
| API Docs | OpenAPI/Swagger |
| File Storage | S3-compatible |
| Logging | Pino |
| Error Tracking | Sentry |
| Observability | OpenTelemetry |
| Unit/Integration Testing | Jest, Supertest |
| E2E Testing | Playwright |
| Load Testing | k6 |
| CI/CD | GitHub Actions |
| Deployment | Docker |
| Reverse Proxy | Nginx or Caddy |
| Monitoring | Prometheus, Grafana |
| Code Quality | ESLint, Prettier |

This is a reference stack, not a requirement to set up everything at project kickoff — add pieces as the project actually needs them.

## Career-stage mental model (illustrative, not a formal ladder)
- Fresher: how do I make the code run?
- Junior: how do I make the feature work correctly?
- Middle: how do I make the system stable, safe, and maintainable?
- Senior: how do I make the system meet present and future needs at reasonable cost, risk, and complexity?
- Staff/Architect: how do multiple systems and teams develop effectively together?
