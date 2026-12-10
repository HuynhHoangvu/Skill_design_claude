# Discovery & Requirements Question Bank

Use this **before** producing a system design, schema, API, or implementation for any new project or sizeable feature. Pick only the questions relevant to what was described — don't fire all of them at once for a small feature. Group them into one tight message; state a reasonable default assumption where you have one and ask for confirmation rather than leaving every question wide open.

## A. Product Discovery (why are we building this)

- What problem is this solving, and for whom? What happens today without it?
- Who are the actual user roles/groups that will touch this (e.g. sales, accounting, admin, end customer)? What can each one see/do?
- What's the MVP scope — what's explicitly *out* for v1?
- What does "done" look like for the first version (acceptance criteria)?
- Is there an existing system/process this replaces or must stay compatible with?

## B. Business Rules (the part people skip)

- Who is allowed to create/view/edit/delete each type of record?
- Who approves/transitions status (e.g. who can mark an order "approved", a visa case "submitted")?
- If the data turns out wrong, who is accountable, and is there an audit trail requirement?
- Are there approval workflows, multi-step states, or things that can't be undone once done?
- Is there money, balance, or anything ledger-like involved? (If yes — flag immediately: this needs a transaction-history table, not a bare mutable column; see master-checklist §04.)

## C. Requirements (functional & non-functional)

- What does the system have to do, concretely (functional)?
- What edge cases exist (empty states, duplicate submissions, partial failures, cancellations)?
- Expected scale: how many users / requests / records now, and in a year? (Decides whether P2 items like sharding even matter.)
- Any hard constraint: budget, deadline, must-use-existing-stack, must integrate with a specific third-party system?
- Any data privacy/compliance requirement (PII, financial data, government ID data, visa/immigration data — Vu's own visa-handbook work touches this)?
- Any availability expectation — is downtime at 2am fine, or does this need to stay up?

## D. System Design (once A-C are answered)

- Single app or does this need to be split into modules/services? (Default: Modular Monolith unless there's a stated scaling reason.)
- What are the core entities and how do they relate (sketch the ERD mentally before coding)?
- Are there multi-step business flows that need an explicit state machine (order status, visa case status, approval flow)?
- Will multiple users ever act on the same record concurrently? If yes, which locking/consistency strategy fits?
- Does this integrate with third-party APIs/webhooks? What happens on timeout, duplicate delivery, or out-of-order events?
- Is this single-tenant or will it ever serve multiple separate customers/orgs (multi-tenancy) — even if not on day one?
- Who else, besides Vu, will need to read/maintain this system later? (Decides how much documentation matters up front.)

## How to ask well

- Batch related questions together with a short label ("Về business rules:", "Về quy mô:") rather than a flat list of 15 bullets.
- Prefer a stated assumption + confirm over an open question when you can reasonably guess: "Mình đoán chỉ admin được approve hồ sơ, member khác chỉ xem — đúng không?" is faster for Vu to answer than "Ai được approve?"
- If Vu says to just proceed with best judgment, state your assumptions explicitly in the design output (e.g. as a short "Assumptions" section) so they're easy to correct later, and move on without further questions.
