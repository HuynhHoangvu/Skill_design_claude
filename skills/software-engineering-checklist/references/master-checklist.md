# Software Engineering Master Checklist

Priority tags: **P0 – Foundation** (consider at project start), **P1 – Production** (finish before/during going live), **P2 – Scaling** (apply when scale/complexity grows). Not every system needs all P2 items.

## 01. Product Discovery
Problem Definition(P0), Stakeholder Analysis(P0), User Persona(P0), User Journey(P0), Business Workflow(P0), Business Rules(P0), MVP Definition(P0), Acceptance Criteria(P0), Product Analytics(P1), Feature Prioritization(P0), Cost-Benefit Analysis(P1).
Example: before designing an ERP/CRM schema, define who can view/edit what, who approves records, who's accountable for bad data — that's business rules, not just CRUD.

## 02. Requirements Engineering
Functional/Non-functional Requirements(P0), Use Cases(P0), User Stories(P0), Edge Cases(P0), Business/Technical Constraints(P0), Data Privacy Requirements(P0), Availability(P0), Performance Requirements(P0), Scalability Requirements(P1).
Example NFR targets for an ERP: API p95 latency ≤300ms, availability 99.9%, RTO ≤2h, RPO ≤1h (illustrative, not mandatory — pick based on business/budget/risk).

## 03. Software Architecture
Modular Monolith(P0), Layered Architecture(P0), Separation of Concerns(P0), Dependency Injection(P0), SOLID(P0), Domain Modeling(P0), Clean Architecture(P1), Hexagonal/Ports&Adapters(P1), DDD(P1), Event-driven(P2), Microservices(P2), CQRS(P2), Event Sourcing(P2), ADRs(P0).
**For NestJS/Next.js/PostgreSQL stacks: start with Modular Monolith, not Microservices.** Suits most SaaS/ERP/e-commerce projects at this stage.

## 04. Database Engineering
ERD(P0), Data Modeling(P0), Normalization(P0), PK/FK(P0), Unique/Check Constraints(P0), Indexing(P0), Composite Index(P1), Query Optimization(P1), EXPLAIN ANALYZE(P1), ACID(P0), Transactions(P0), Isolation Levels(P0), Row-level/Optimistic/Pessimistic Locking(P1), Deadlock Handling(P1), Connection Pooling(P1), Migrations(P0), Soft Delete(P1), Audit Trail(P1), Data Retention(P1), Read Replica(P2), Partitioning(P2), Sharding(P2).
**Balance/financial data rule:** never store just a mutable `balance` column updated in place — keep a transaction history table, update both consistently in the same DB transaction. For complex finance: study Double-entry Accounting, Reconciliation, Immutable Ledger, and use exact decimal or smallest-unit integer representations for money, never floats.

## 05. API Design & Integration
REST Design(P0), HTTP Semantics(P0), DTO/Schema Validation(P0), API Docs/OpenAPI(P0), Pagination(P0), Filtering/Sorting(P0), Standard Error Response(P0), API Versioning(P1), Rate Limiting(P1), Idempotency(P1), Webhook Processing(P1), Timeout(P1), Retry Policy(P1), Exponential Backoff+Jitter(P1), Contract Testing(P1), Circuit Breaker(P2), API Gateway(P2), GraphQL(P2), gRPC(P2).
Key question for any API: what happens if the client retries, drops connection, sends bad data, or calls concurrently?

## 06. Authentication & Authorization
Authentication(P0), Authorization(P0), Password Hashing(P0), Session Management(P0), JWT(P1), Refresh Token Rotation(P1), RBAC(P0), Resource-level Authorization(P0), ABAC(P2), OAuth2.0(P1), OIDC(P1), MFA/2FA(P1), Account Recovery(P0), Session Revocation(P1), Tenant Isolation(P0 if multi-tenant).
**Hiding a button on the frontend is not authorization.** The backend must check permission on every protected resource/action.

## 07. Application Security
Threat Modeling, OWASP Top 10, Input Validation, SQL Injection Prevention, XSS Prevention, CSRF Protection, SSRF Prevention, CORS Configuration, CSP, Security Headers, Secrets Management, Encryption at Rest/in Transit, File Upload Security, Dependency Scanning, SAST/DAST, PII Protection, Log Redaction, Least Privilege.
Recommend OWASP ASVS (Application Security Verification Standard) over just the OWASP Top 10 list for anything real.

## 08. Frontend Engineering
Component Architecture, Design System, State Management, Server State Management, SSR/CSR/SSG/ISR, Form Validation, Error Boundary, Loading/Empty States, Optimistic Updates, Request Cancellation, Code Splitting, Lazy Loading, Image Optimization, a11y, Responsive Design, i18n, SEO, Core Web Vitals, Feature Flags, Frontend Monitoring.
Good frontend handles offline, server errors, empty data, rapid user actions, and expired sessions — not just the happy path.

## 09. Caching Strategy
Redis Caching, Cache-aside, TTL, Cache Invalidation, Cache Key Design, Cache Stampede, HTTP Caching, CDN Caching, Client-side Caching, Cache Hit Ratio, Cache Consistency, Cache Eviction.
**Never cache balance, inventory, or payment status and use that cached value to decide a transaction** — those need a trustworthy, consistent source.

## 10. Background Jobs & Messaging
Message Queue, Background Worker, Job Scheduling, Job Retry, Dead Letter Queue, Job Idempotency, Job Prioritization, Job Timeout, Queue Monitoring, Concurrency Control, Pub/Sub, Event Ordering, Transactional Outbox, Consumer Deduplication.
Transactional Outbox solves: DB write succeeds but the corresponding event never gets published. Consumers must still handle duplicate delivery safely.

## 11. Distributed Systems & Reliability
Race Conditions, Atomic Operations, Idempotency, Distributed Locking, Strong/Eventual Consistency, CAP Theorem, At-least-once/At-most-once Delivery, Saga Pattern, Compensating Transactions, Circuit Breaker, Bulkhead Pattern, Graceful Degradation, Backpressure, Fault Tolerance, Single Point of Failure, High Availability.
Don't over-implement all of this for a small project — but recognize the symptoms when a system grows.

## 12. Testing Engineering
Unit, Integration, E2E, Contract, Regression, Smoke, Load, Stress, Spike, Soak, Concurrency, Security Testing, Test Fixtures, Mocking/Stubbing, Test Coverage, UAT.
Recommended stack: Jest/Vitest, Supertest, Playwright, Testcontainers, k6.

## 13. Performance Engineering
Latency, Throughput, p50/p95/p99, CPU/Memory Profiling, Memory Leak Detection, Event Loop Lag (Node.js), N+1 Query Problem, Slow Query Detection, Connection Pool Optimization, Batch Processing, Streaming, Compression, Horizontal/Vertical Scaling, Load Balancing, Capacity Planning.
When testing an API, look beyond average response time: check p95/p99, error rate, req/s, CPU, RAM, DB connections, and queue wait time.

## 14. DevOps & Infrastructure
Linux Fundamentals, Docker, Docker Compose, Container Health Checks, Nginx/Reverse Proxy, DNS, HTTPS/TLS, CI/CD, Environment Management, Env Vars, Secret Injection, IaC, Terraform, Rolling/Blue-Green Deployment, Canary Release, Rollback Strategy, Container Registry, Kubernetes(P2), Cloud Networking, Firewall/Network Isolation.
For most of Vu's project scale: Docker + Docker Compose + GitHub Actions + Nginx + a VPS or managed platform is enough. No need to rush into Kubernetes.

## 15. Observability & Monitoring
Structured Logging, Log Levels, Request ID, Correlation ID, Error Tracking, App/Infra Metrics, Distributed Tracing, Health/Readiness Checks, Uptime Monitoring, Alerting, SLI/SLO/SLA, Error Budget, Incident Response, Root Cause Analysis, Postmortem.
Google SRE's 4 golden signals: **latency, traffic, errors, saturation.** Suggested stack: Sentry, Pino, OpenTelemetry, Prometheus, Grafana.

## 16. Backup, Recovery & Disaster Recovery
Automated/Full/Incremental Backup, Point-in-time Recovery, Backup Encryption, Off-site Backup, Backup Retention, Restore Testing, RPO, RTO, Disaster Recovery Plan, Failover, Data Reconciliation.
**A backup that's never been test-restored isn't proven to work.**

## 17. Code Quality & Maintainability
SOLID, DRY, KISS, YAGNI, Type Safety, Naming Convention, Coding Standards, ESLint/Prettier, Code Review, Refactoring, Technical Debt Management, Dependency Management, Design Patterns, Static Analysis, Git Workflow, PR Standards, AI-assisted Development.
AI can help write code/tests/docs, but you're still responsible for verifying business logic, security, dependencies, and quality of generated code.

## 18. Multi-tenancy & SaaS Engineering
Tenant Identification, Tenant Isolation, Shared/Schema-per-tenant/DB-per-tenant, Tenant-aware Caching/Authorization, Subscription Management, Feature Entitlements, Usage Metering/Quotas, Billing Lifecycle, Tenant Onboarding, Tenant Data Export, Custom Domains, White-label Architecture.
Multi-brand (shared backend, different branding) is not the same as multi-tenant (actual data isolation) — don't assume one implies the other.

## 19. Documentation & Engineering Management
PRD, Technical Design Document, System Architecture Diagram, ERD, Sequence Diagram, State Machine Diagram, API Spec, ADR, README, Environment Setup Guide, Deployment Guide, Runbook, Test Plan, Incident Report, Changelog, Data Dictionary, Permission Matrix, Risk Register.
A good system can be handed off to another developer without depending entirely on the original builder.

## 20. Cost Optimization & Continuous Improvement
Infrastructure Cost, Cost per Request/User, Resource Utilization, Right-sizing, Storage Lifecycle, Dependency Optimization, Third-party Cost, Product Metrics, Funnel Analytics, User Feedback, Feature Usage, A/B Testing, Engineering Metrics, Technical Debt Review, Architecture Review.
AWS Well-Architected Framework's 6 pillars: operational excellence, security, reliability, performance, cost optimization, sustainability — usable as a periodic architecture review framework.

---

## Suggested reference stack (NestJS/Next.js/PostgreSQL projects)
Frontend: Next.js+TS · Backend: NestJS · DB: PostgreSQL · ORM: Prisma/TypeORM · Cache: Redis · Jobs: BullMQ · Validation: Zod/class-validator · API docs: OpenAPI/Swagger · Storage: S3-compatible · Logging: Pino · Errors: Sentry · Observability: OpenTelemetry · Testing: Jest+Supertest, Playwright, k6 · CI/CD: GitHub Actions · Deploy: Docker · Proxy: Nginx/Caddy · Monitoring: Prometheus+Grafana · Lint: ESLint/Prettier.
This is a reference, not a requirement to install everything at project init.

## Recommended learning priority for Vu specifically
Given his existing hands-on experience, the 5 highest-leverage areas to deepen are: Database Engineering, Software Architecture & DDD, Distributed Systems & Data Consistency, Application Security, Observability & Production Engineering.

## Key books/docs
AWS Well-Architected Framework · Microsoft Cloud Design Patterns · OWASP ASVS · Google SRE Book · PostgreSQL Docs · OpenTelemetry · Grafana k6 · Playwright · Martin Fowler · The Twelve-Factor App.
Books in order: *Designing Data-Intensive Applications* (Kleppmann) → *Fundamentals of Software Architecture* (Richards/Ford) → *Release It!* (Nygard) → *A Philosophy of Software Design* (Ousterhout) → *Building Microservices* (Newman).
