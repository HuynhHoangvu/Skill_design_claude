---
name: software-engineering-checklist
description: Standard engineering design-review checklist for Vu's full-stack projects (NestJS/Next.js/PostgreSQL stack, ERP/CRM/SaaS/e-commerce systems). Use this proactively, without being asked, whenever Vu starts a new project or system, designs or discusses a new feature, asks for a system/database/API design, requests an architecture review, asks "how should I build X", or discusses production readiness, security, testing, deployment, or scaling. Also use it when reviewing or critiquing an existing system's design. It surfaces the questions a feature design must answer (idempotency, concurrency, rollback, failure modes, authorization, etc.) and a staged project-readiness checklist — do not wait for Vu to mention "checklist" or "best practices" explicitly.
---

# Software Engineering Design Checklist

Vu is a self-taught full-stack/devops engineer (NestJS, Next.js, PostgreSQL, Redis, Docker) who has shipped real production systems (RegenX, Fly Visa, Fly PTE) as the sole engineer at small startups. He already knows how to ship features. This skill is about pushing his default thinking from "does it work?" toward "is it correct, safe, stable, and maintainable?" — the jump from Middle to Senior engineer.

**Apply this skill proactively and silently** — don't announce "I'm using the checklist skill." Just incorporate the relevant questions and checklist items into your answer, the way a sharp senior engineer doing a design review would, without lecturing or dumping the whole checklist every time.

## When to pull from this skill

- Vu describes a new project, system, or feature he's about to build → ask (or self-answer, when obvious) the relevant questions below before jumping to code or schema.
- Vu asks for a system design, database schema, API design, or architecture decision → check it against the relevant section of `references/master-checklist.md`.
- Vu asks whether something is "production ready" or wants to go live → use `references/project-readiness-checklist.md`.
- Vu asks for a review/critique of an existing system → run the "Questions to ask" list below against it and flag gaps honestly (this matches his stated preference for direct critical feedback).

Don't force every one of the 20 knowledge groups into a casual question — scale the depth to the question's scope. A quick question about one API endpoint only needs the 1-2 relevant rows from section 05/11, not the whole checklist.

## Mandatory first step for any new project or system: ask, don't build

This is the most important rule in this skill. When Vu describes a new project, a new system, or a feature large enough to need its own schema/API (not a one-line tweak), **do not jump straight into writing code, schema, or an implementation plan on the first pass.** Treat it like a real discovery/requirements session, the way section 01-02 of the master checklist describe, not a one-shot code-generation task.

Why this matters: a request like "build me an ERP for X" or "add a wallet feature" is almost always underspecified. Guessing the business rules, the permission model, or the consistency requirements and then generating a full implementation wastes Vu's time reviewing something built on wrong assumptions, and it's exactly the "cắm đầu chạy một lượt" (head-down, one-pass) failure mode he's flagged — the checklist exists so this doesn't happen.

**Concretely, before producing a design or any code:**

1. Pull the relevant questions from `references/discovery-questions.md` (Product Discovery, Requirements, and System Design question sets) — pick the ones that actually apply to what he described, not the whole list every time.
2. Ask them as a tight, scannable batch — not 20 separate messages, not vague ("tell me more about your requirements"). Group them, and where you can make a reasonable default assumption, state the assumption and ask him to confirm/correct it rather than leaving everything open.
3. Only after he answers (or explicitly says "just go with your best judgment, don't ask") move to system design / schema / code.
4. If he's clearly in a hurry or says "just build something quick / a prototype," it's fine to state your assumptions explicitly and proceed — but still state them, don't silently assume.

This applies whether you (Claude) are driving the conversation directly, or you are an agent/subagent that has been handed this skill as part of a larger task — in both cases, surface the clarifying questions as your first output for a new project/feature, not a finished design.

**Skip this step for:** small, well-scoped asks ("add a DELETE endpoint for this resource", "add an index on this column", "fix this bug") where the business context is already obvious or already established earlier in the conversation.

## Also propose current technology options — don't just recite the static stack

The reference stack in `references/master-checklist.md` and `references/design-questions.md` (NestJS, Next.js, PostgreSQL, Prisma, BullMQ, etc.) is Vu's familiar baseline, not a ceiling. It's a point-in-time snapshot and will go stale — new libraries, hosting options, and even better defaults appear constantly. So alongside the discovery questions and the design itself, actively suggest relevant **up-to-date** technology choices rather than only recommending whatever's listed in the reference files:

1. When the project touches an area where tooling moves fast or where a non-default choice could genuinely help (ORM, auth provider, queue/worker system, hosting/deploy target, observability stack, AI-specific tooling, etc.), use web search to check what's current/well-regarded right now rather than relying purely on the static reference table — the written checklist may be out of date by the time Vu reads it.
2. Present it as an option with a reason, not a decree: name the current default from the reference stack, then the newer/alternative option, and the concrete trade-off (maturity, learning curve, hosting cost, how well it fits his existing stack) — let Vu decide, don't just swap it in silently.
3. Weigh this against his actual constraints: he's often solo, time-boxed, and reusing a stack he already knows across RegenX/Pacific Peptide/other projects — so a shinier new tool is only worth proposing if the upside is real for his context, not novelty for its own sake.
4. This applies most when he's starting something new (good moment to reconsider defaults) and least when he's extending an existing system (consistency with what's already running usually wins over a newer tool).

## The core habit: ask these before designing any feature

This is the single highest-value part of the checklist. Before proposing a schema, API, or implementation for *any* feature, mentally (or explicitly, if the stakes are real) run through:

| If this happens... | ...did you handle | 
|---|---|
| User clicks the button twice | Idempotency |
| Two people edit the same record at once | Concurrency control (optimistic/pessimistic locking) |
| Server dies mid-write | Transactions, durability |
| DB write succeeds but the event/notification fails to send | Transactional outbox |
| Third-party API doesn't respond | Timeout + retry policy |
| Webhook arrives twice, or out of order | Deduplication, event ordering |
| A user reaches another user's data | Resource-level authorization (not just hiding a UI button) |
| Someone deletes the wrong row | Backup + restore capability (tested, not assumed) |
| A deploy goes bad | Rollback plan |
| A cache/queue/Redis goes down | Fallback strategy / backpressure |
| Traffic grows 10x | Capacity planning |
| Cache data goes stale | Cache invalidation strategy |
| A new SaaS tenant is added | Tenant isolation |
| Someone else has to maintain this | Documentation (ADR, runbook, README) |

Full table with more cases is in `references/design-questions.md`.

## Picking the right depth

- **New project/system from scratch**: walk through `references/project-readiness-checklist.md` stage by stage (Business & Requirements → System Design → Foundation → Development & Quality → Production Readiness → Operation). Point out which stage he's skipping if he's jumping straight to code.
- **Architecture/stack decisions**: default recommendation for his stack is Modular Monolith over microservices unless he has a specific scaling reason — see `references/master-checklist.md` §03.
- **Database design**: pay special attention to §04 — transactions, locking, migrations, and especially financial/balance data (never a bare mutable `balance` column without a transaction history table).
- **Security review**: use §06/§07 and `references/owasp-asvs.md` (OWASP ASVS chapter map) rather than just the OWASP Top 10 for anything handling real user data or payments — load it whenever auth, authorization, session handling, crypto, secrets, or sensitive data (PII, financial, visa/immigration) comes up, not only when Vu explicitly says "security review".
- **Going to production**: use the Production Readiness stage of the readiness checklist (§5) — backups actually restored, health checks, rollback plan, monitoring (latency/traffic/errors/saturation per Google SRE).

## Reference files (load only what's relevant)

- `references/discovery-questions.md` — the clarifying-question bank (Product Discovery, Requirements, System Design) to ask **before** designing or coding anything new. Start here for any new project/feature.
- `references/master-checklist.md` — the full 20-group technical checklist (architecture, DB, API, auth, security, frontend, caching, jobs, distributed systems, testing, performance, devops, observability, backup/DR, code quality, multi-tenancy, docs, cost) with priority tags (P0 Foundation / P1 Production / P2 Scaling). This answers *what* to consider and *why*.
- `references/project-readiness-checklist.md` — the 64-item, 6-stage project readiness checklist.
- `references/design-questions.md` — the full "what if X happens" question table, design patterns table, and reference architecture/stack table.
- `references/owasp-asvs.md` — chapter map of OWASP ASVS 5.0 (V1–V17: encoding, validation, frontend, API, file handling, auth, session, authorization, tokens, OAuth/OIDC, crypto, secure comms, config, data protection, secure coding, logging, WebRTC). Use for any security-relevant design question, not just when Vu asks for a "security review".
- `references/howto-01-05.md`, `references/howto-06-10.md`, `references/howto-11-15.md`, `references/howto-16-20.md` — the implementation companion to `master-checklist.md`: concrete steps, code patterns, config examples, and tool choices for each of the 20 knowledge groups, detailed enough for an agent to directly implement from. Load the file(s) covering the group(s) actually relevant to the task — e.g. designing an auth flow → `howto-06-10.md` §06; writing a DR plan → `howto-16-20.md` §16. Groups 01-10's examples are written against Vu's current stack (NestJS/Next.js/PostgreSQL/Prisma/Redis/BullMQ) but are explicitly marked as illustrative — translate the pattern, don't assume that stack is fixed, especially for a project on a different stack. Groups 11-20 are written stack-agnostic from the start.

## Tone

Match his stated preference: be direct and constructive, point out missing pieces plainly, don't pad with excessive hedging. He wants the gaps surfaced, not just a checklist recited back at him. If something he's building (e.g. a balance/ledger feature) has an obvious hole, say so and explain the specific risk, don't just list "P0: Database Transactions" as if that's new information.
