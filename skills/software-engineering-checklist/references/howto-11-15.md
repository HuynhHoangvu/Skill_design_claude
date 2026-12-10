# How-To Reference: Groups 11–15

Stack-agnostic implementation guidance. Code examples are illustrative pseudocode — the same principle applies across most stacks (Node/NestJS, Java/Spring, Go, Python/Django, .NET, etc.) unless stated otherwise.

---

## 11. Distributed Systems & Reliability

### Race conditions
A race condition exists when the outcome depends on the relative timing of two or more concurrent operations touching shared state. Spot them by asking: "if two requests hit this code at the exact same instant, could they both read the same stale value and both write based on it?" Classic signs: read-then-write sequences without a lock ("check-then-act"), in-memory counters shared across requests/threads, "last write wins" updates to the same row, TOCTOU (time-of-check-to-time-of-use) gaps.

Common fixes, from lightest to heaviest:
1. **Atomic DB operations** — push the read-modify-write into a single statement the database executes atomically: `UPDATE accounts SET balance = balance - 100 WHERE id = ? AND balance >= 100`, then check rows-affected == 1. This avoids ever loading the value into application memory.
2. **Compare-and-swap (CAS)** — read a value plus a version/etag, then write conditioned on that version: `UPDATE table SET data = ?, version = version + 1 WHERE id = ? AND version = ?`. If 0 rows affected, someone else won the race; retry or fail.
3. **Database row locks** — `SELECT ... FOR UPDATE` inside a transaction to block concurrent readers/writers of the same row until commit.
4. **Application-level locks** — in-process mutex/semaphore for single-instance concurrency; insufficient once you run more than one instance.
5. **Distributed locks** — needed when the critical section spans multiple processes/instances (see below).

### Atomic operations
Prefer operations the underlying system guarantees as a single indivisible step: DB `UPDATE ... SET x = x + 1`, Redis `INCR`/`SETNX`, compare-and-set primitives in your language's atomics/concurrency library. Never implement "increment" as "read value, add one, write value" across a network boundary.

### Idempotency
A request is idempotent if performing it twice has the same effect as performing it once. This matters because networks retry: clients retry on timeout, message queues redeliver, load balancers resend.

- **Idempotency keys**: the caller generates a unique key (UUID) per logical operation and sends it with the request (e.g., `Idempotency-Key` header). The server stores `(key -> result)` the first time it processes the request; on a repeat key, it returns the stored result without re-executing the side effect. Implementation: a unique constraint on the idempotency key column in the table that records "operation attempted," combined with a transaction that both performs the side effect and records the key.
- **Natural idempotency via upserts**: design the write itself to be safely repeatable — `INSERT ... ON CONFLICT (id) DO UPDATE` or `INSERT ... ON CONFLICT DO NOTHING`, "set status to X" instead of "increment status," PUT-style full-state replacement instead of PATCH-style deltas.
- For non-idempotent-by-nature actions (e.g., "charge a card," "send an email"), always wrap with an idempotency key — these are the operations where duplicate execution causes real damage (double charge, duplicate email).

### Distributed locking
Needed when a critical section must run on only one node at a time across a fleet.

- **Redis-based lock (`SET key value NX PX ttl`)**: simple, fast, good enough for reducing duplicate work (e.g., "only one worker should run this cron job"). Trade-off: a single Redis instance is a single point of failure for the lock, and clock/GC pauses can cause a lock to expire while the holder still thinks it owns it — leading to two holders overlapping.
- **Redlock algorithm**: acquires the same lock across a majority of N independent Redis instances with a shared TTL; considered acquired only if a majority agree within the TTL window. More resilient to a single Redis node failing, but adds operational complexity (N independent instances) and has had its safety guarantees formally disputed (Martin Kleppmann's critique) — treat it as "good for efficiency locks, not for correctness-critical locks."
- **DB advisory locks** (e.g., Postgres `pg_advisory_lock`): piggyback on a database you already run and already have transactional guarantees for; simpler ops story than standing up Redis, but ties lock lifetime to a DB connection/session and doesn't scale as well under very high lock churn.
- **General rule**: use a distributed lock to avoid duplicate/wasteful work, not as the sole mechanism protecting data correctness — combine it with idempotency or CAS at the data layer as a second line of defense, because locks can fail to be mutually exclusive under partition/clock skew.

### Strong vs eventual consistency
- **Strong consistency**: every read sees the latest committed write. Required for: account balances, inventory counts that must never oversell, anything where stale reads cause a business-rule violation. Costs latency/availability because you must coordinate (quorum reads/writes, single leader).
- **Eventual consistency**: reads may return stale data for some window, but will converge. Acceptable for: view/like counters, search index freshness, activity feeds, analytics, cached product descriptions. Buys you lower latency and higher availability.
- Decide per-data-type, not per-system — one application typically mixes both (strong for the ledger, eventual for the recommendation feed).

### CAP theorem in practice
During a network partition you must choose between Consistency (every node sees the same data) and Availability (every request gets a response). You cannot have both during the partition; you can always have both when there is no partition.
- Practical decision rule: ask "if the network splits right now, would this feature rather return a slightly-stale/degraded answer (choose A) or refuse to answer at all until it can be sure (choose C)?" Payments, auth, stock reservation → lean C. Search, recommendations, read-heavy dashboards, social feeds → lean A.
- Most real systems are tunable per-operation (e.g., Cassandra/DynamoDB consistency levels, read-your-writes vs. eventually-consistent reads) rather than globally CP or AP.

### At-least-once vs at-most-once delivery
- **At-least-once**: the system retries until it gets an acknowledgment, so a message/event may be delivered more than once. Requires idempotent consumers (see above). This is the default and generally preferred because losing messages is usually worse than duplicating them.
- **At-most-once**: delivered zero or one times — simpler consumer logic, but silent data loss on failure. Only acceptable for truly disposable data (best-effort metrics, non-critical notifications).
- **Exactly-once** is not achievable end-to-end across independent systems in general; what vendors call "exactly-once" is really at-least-once delivery + idempotent processing achieving an exactly-once *effect*. Design for that instead of chasing true exactly-once semantics.

### Saga pattern
Used to maintain data consistency across multiple services/databases without a single distributed transaction (no 2PC across service boundaries). A saga is a sequence of local transactions; each step publishes an event/triggers the next step, and if a step fails, compensating transactions undo the preceding steps.

Example: **Order → Payment → Shipping**
- Step 1: Order service creates order (status: `PENDING`).
- Step 2: Payment service charges the card. Success → emits `PaymentCompleted`. Failure → emits `PaymentFailed`.
- Step 3 (on `PaymentCompleted`): Shipping service reserves inventory and schedules shipment. Success → `ShipmentScheduled`. Failure → `ShipmentFailed`.
- Compensation on `ShipmentFailed`: Payment service issues a refund (compensating transaction), Order service marks order `CANCELLED`.
- Compensation on `PaymentFailed`: Order service marks order `CANCELLED` directly, no refund needed since payment never succeeded.

**Orchestration**: a central orchestrator (explicit state machine/workflow engine) calls each service in turn and explicitly invokes compensations on failure. Easier to understand, test, and observe as a single place holds the flow; the orchestrator is a new component to build and can become a bottleneck/coupling point.

**Choreography**: each service listens for events from others and reacts, with no central coordinator — fully decentralized. Scales well and keeps services decoupled, but the overall flow is implicit (spread across services), making it harder to trace, debug, and reason about failure paths; watch for hidden cyclic dependencies between services.

**Rule of thumb**: 2–4 steps, simple compensation → choreography is fine. 5+ steps, complex branching, or you need a visual/auditable flow → orchestration (e.g., via a workflow engine).

**Compensating transactions**: must be designed per step at the time you design the step itself, not bolted on later. They are not automatic rollbacks — they are new, deliberate forward-moving transactions that semantically undo the effect ("refund" is not "un-charge"; "release reserved inventory" is not "un-reserve"). Some steps may be irreversible (e.g., an email already sent) — compensate with a corrective action (send a follow-up "disregard previous email") instead.

### Circuit breaker pattern
Protects a caller from a failing/slow downstream dependency by failing fast instead of piling up blocked calls.

States:
- **Closed**: requests flow normally; failures are counted in a rolling window.
- **Open**: once failure rate/count crosses a threshold, the breaker trips — all calls fail immediately (or return a fallback) without hitting the downstream, for a configured cooldown period.
- **Half-open**: after the cooldown, allow a small number of trial requests through. If they succeed, close the breaker (resume normal traffic); if they fail, re-open and restart the cooldown.

Generic implementation approach: wrap the downstream call in a breaker object that tracks `{state, failureCount, lastFailureTime, successThreshold, failureThreshold, cooldownMs}`. On each call: if `open` and cooldown not elapsed, short-circuit immediately; if `open` and cooldown elapsed, move to `half-open` and allow the call; on success, reset failure count (and close if `half-open`); on failure, increment count and open the breaker if threshold exceeded. Most ecosystems have a library for this (resilience4j for Java, Polly for .NET, opossum for Node) rather than hand-rolling it.

### Bulkhead pattern
Named after ship compartments: isolate resource pools (thread pools, connection pools, semaphores) per downstream dependency so that one slow/failing dependency cannot exhaust resources needed by unrelated calls. Implementation: give each external dependency its own bounded connection pool / thread pool / concurrency limiter instead of sharing one global pool; size each pool based on that dependency's expected latency and your acceptable queueing.

### Graceful degradation
When a non-critical dependency fails, continue serving the core function in a reduced form rather than failing the whole request. Examples: product page still renders if the "recommended items" service times out (just omit that section); search still works if the personalization service is down (fall back to generic ranking); checkout still completes if the loyalty-points service is unreachable (apply points asynchronously later). Pattern: wrap non-critical calls with a timeout + fallback value, and make sure the fallback path is tested, not just assumed.

### Backpressure
When a producer generates work faster than a consumer can process it, something must give. Options:
- **Queue-based buffering**: insert a message queue between producer and consumer so the consumer pulls at its own pace; monitor queue depth and alert/autoscale consumers when it grows.
- **Rate limiting upstream**: reject or delay producer requests (HTTP 429, TCP-level flow control) once the system is at capacity, rather than accepting unbounded work.
- **Bounded queues/buffers**: always cap queue size; an unbounded queue just moves the failure from "fast crash" to "slow OOM."
- **Load shedding**: under extreme load, deliberately drop lowest-priority work to protect capacity for critical work.

### Fault tolerance, SPOFs, and high availability
General principles: assume every component will fail eventually; design so no single component failure takes down the whole system; prefer many small blast radii over one big one.

- **Identify single points of failure**: draw the request path end-to-end (DNS → load balancer → app servers → cache → database → third-party APIs) and ask "if this one box/service disappears, does everything stop?" Common SPOFs: a single database instance with no replica, a single DNS provider, a hardcoded IP instead of a pool, a cron job that only one machine runs, a single message broker node.
- **Remove them**: redundant instances behind a load balancer, database primary + replica(s) with automated failover, multi-AZ/multi-region for critical paths, no "pet" servers that are irreplaceable.
- **High availability basics**: run ≥2 instances of every stateless service; put a load balancer in front that performs **health checks** (liveness: "is the process up," readiness: "can it currently serve traffic") and automatically routes traffic away from unhealthy instances; use **failover** for stateful components (automatic promotion of a replica to primary on primary failure); test failover regularly (it's common for failover to be broken and nobody notices until the real outage).

---

## 12. Testing Engineering

### Unit tests — AAA pattern
Structure every unit test as **Arrange** (set up inputs, mocks, and the object under test), **Act** (invoke the one behavior under test), **Assert** (check the outcome). Keep one logical behavior per test; name tests descriptively (`calculatesDiscount_whenCouponExpired_returnsZero`). Mock/stub external dependencies (DB, network, filesystem, clock) so the test is fast, deterministic, and isolated to the unit's own logic — if a "unit" test touches a real database it is an integration test wearing a unit test's name.

```
// illustrative — applies across xUnit/JUnit/pytest/Jest/Go testing etc.
test("applies 10% discount for VALID10 coupon") {
  // Arrange
  const pricing = new PricingService(mockCouponRepo.returning(validCoupon));
  // Act
  const result = pricing.applyCoupon(100, "VALID10");
  // Assert
  expect(result).toBe(90);
}
```

### Integration testing
Tests the real interaction between your code and a real (or near-real) dependency — actual database, actual message broker — rather than a mock, to catch issues mocks hide (wrong SQL, serialization mismatches, transaction behavior). **Testcontainers concept**: spin up the real dependency (Postgres, Redis, Kafka, etc.) in an ephemeral Docker container for the duration of the test run, run tests against it, then tear it down — giving production-like behavior without a shared, stateful test environment. This pattern exists for most major languages (Testcontainers libraries for Java, Node, Python, Go, .NET).

### E2E testing
Drives the application the way a real user would, through the actual UI/API surface, exercising the full stack together (frontend + backend + DB). Browser-automation tools in this category (Playwright, Cypress, Selenium) script a real or headless browser: navigate, click, fill forms, assert on rendered output. Keep the E2E suite small and focused on critical user journeys (login, checkout, core workflow) — it's the slowest and most brittle layer, so don't duplicate unit-test-level coverage here.

### Contract testing
For systems with multiple independently-deployed services communicating over APIs/events, contract testing (the Pact-style, consumer-driven-contract concept) lets the **consumer** define its expectations of a **provider's** API as a machine-readable contract; the provider then verifies, in its own CI pipeline, that it satisfies every consumer's contract — without needing a full end-to-end environment with both services running. Catches breaking API changes before deployment, decoupling teams from needing to run each other's full stack to test integration.

### Regression testing
Every bug fix should come with a test that reproduces the bug and would fail without the fix — this is how a bug stays fixed. Maintain the suite as a living asset: run it on every commit/PR via CI, and gate merges on it passing (branch protection requiring the test job to succeed). Delete or update tests that no longer reflect intended behavior; a red test that's routinely ignored trains the team to ignore red tests.

### Smoke testing
A minimal, fast set of checks run immediately after deployment to verify the system is fundamentally alive before trusting it with real traffic: "does the app start," "does `/health` return 200," "can I log in," "does the homepage render." Should run in seconds to low minutes — not a substitute for the full suite, just a fast kill-switch signal for a broken deploy.

### Load / stress / spike / soak testing
- **Load testing**: apply expected production-level traffic and measure latency/error rate/throughput — confirms the system meets its target under normal expected load.
- **Stress testing**: increase load well beyond expected levels until the system breaks, to find the actual ceiling and how it fails (gracefully with 503s and backpressure, or catastrophically with crashes/data corruption).
- **Spike testing**: suddenly jump traffic from low to very high (and sometimes back down) to see how the system handles sudden bursts — tests autoscaling reaction time and queue absorption.
- **Soak testing** (a.k.a. endurance testing): run a moderate sustained load for an extended period (hours/days) to catch issues that only appear over time — memory leaks, connection pool exhaustion, disk filling with logs, clock drift.
- Tool category: all of the above are generated with load-testing tools that script virtual users/requests and report latency distributions — pick by ecosystem fit: k6 (JS-scripted, good for CI integration and developer-friendly scripting), Gatling (JVM, high throughput, good reports), JMeter (GUI-driven, long history, heavier).

### Concurrency testing
Verify behavior when multiple requests/threads act on the same resource simultaneously — this is where race conditions (Group 11) actually get caught before production. Approach: write a test that fires N concurrent requests/threads at the same endpoint/function (e.g., N simultaneous "redeem coupon" calls for a coupon with `max_uses=1`) and assert that only the correct number of successes occurred and no double-processing happened. Use your language's concurrency primitives to launch truly parallel calls, not just sequential calls in a loop.

### Security testing basics
Overlaps with, but is distinct from, functional testing:
- **SAST (Static Application Security Testing)**: scans source code without executing it, looking for known-vulnerable patterns (SQL built by string concatenation, hardcoded secrets, use of insecure crypto). Runs in CI on every commit.
- **DAST (Dynamic Application Security Testing)**: probes the running application from the outside (like a scanner-driven attacker) — fuzzing inputs, trying injection payloads, checking for missing security headers. Runs against a deployed test environment, typically on a schedule or pre-release.
- Both are automatable gates to add to CI/CD alongside functional tests; neither replaces manual security review/pen testing for high-risk systems.

### Test fixtures and factories
A **fixture** is a known, reusable piece of test setup data/state (a pre-created user record, a seeded database state). A **factory** is a function/class that *generates* test objects with sensible defaults and allows overriding only the fields relevant to the test, avoiding giant repeated object literals in every test:

```
// illustrative
function makeUser(overrides = {}) {
  return { id: uuid(), email: "test@example.com", role: "member", ...overrides };
}
// test-specific: makeUser({ role: "admin" })
```

This keeps tests readable (only the relevant field is visible) and resilient to schema changes (add a new required field once, in the factory, not in every test).

### Mocking/stubbing principles
A **stub** returns canned responses; a **mock** additionally asserts that it was called in the expected way (right arguments, right number of times). Mock only at architectural boundaries you don't own or that are slow/non-deterministic (network calls, clocks, random number generators, third-party APIs) — avoid mocking your own internal collaborators excessively, which couples tests to implementation details and makes refactoring painful even when behavior is unchanged.

### Test coverage
Coverage percentage measures which lines/branches *executed* during tests — it says nothing about whether the right *assertions* were made. 100% coverage with no assertions, or assertions that never fail, is worthless. Use coverage as a tool to find **untested** code paths (a dip in coverage on a new file is a real signal to go look), not as a target to maximize for its own sake. A team chasing "90% coverage" as a KPI often produces low-value tests that assert nothing meaningful just to touch the line.

### User acceptance testing (UAT)
The final validation step where actual business stakeholders/end users verify the system meets real-world requirements, typically against a staging environment with production-like data, using real workflows rather than technical test cases. Process: define acceptance criteria up front (ideally as part of the original requirements, phrased as user-observable outcomes), have actual users/stakeholders execute them, and treat failures here as blocking release even if all automated tests passed — automated tests check "built the thing right," UAT checks "built the right thing."

---

## 13. Performance Engineering

### Measuring latency and throughput
- **Latency**: time for a single request to complete (often per-stage: network, queueing, processing, DB).
- **Throughput**: requests/transactions handled per unit time (RPS, TPS).
- They trade off under load: as concurrency rises, throughput rises until a saturation point, after which latency spikes sharply and throughput plateaus or falls (a classic load-test curve). Always measure both together, and always at multiple load levels, not just one.

### Percentiles — why averages lie
An average can look fine while a meaningful fraction of users have a terrible experience, because a few very slow outliers are diluted by many fast requests. Percentiles describe the distribution directly:
- **p50 (median)**: half of requests are faster than this — "typical" experience.
- **p95**: 95% of requests are faster than this — captures the "somewhat unlucky" tail.
- **p99**: 99% of requests are faster than this — captures the "very unlucky" tail, often where real user complaints live (and at scale, p99 can still be thousands of affected requests per day).
- Reading a percentile chart: if p50 is flat but p99 is spiking, you likely have an intermittent issue (GC pauses, lock contention, a slow downstream dependency occasionally timing out) rather than a systemic slowdown — look for what's different about the slow 1%, not the average case.

### CPU profiling
Use a sampling profiler to see where CPU time is actually spent, rather than guessing. Per ecosystem:
- **Node.js**: `--prof` + processing the tick log, or `clinic.js` (`clinic flame`) for flamegraphs.
- **Java**: JDK Flight Recorder (JFR) for low-overhead continuous profiling, viewed in tools like JDK Mission Control.
- **Python**: `py-spy` (sampling profiler that attaches to a running process without code changes).
- **Go**: built-in `pprof` (`net/http/pprof` for live services, `go tool pprof` to analyze).
- **.NET**: `dotnet-trace` / Visual Studio Profiler.
General method: profile under realistic load (not an idle process), generate a flamegraph, and look for unexpectedly wide frames (functions consuming disproportionate CPU time relative to what they should logically cost).

### Memory profiling and leak detection
A leak shows up as memory usage climbing over time under steady load and never returning to baseline, even after garbage collection (for managed languages) or explicit frees (for unmanaged). Approach: take heap snapshots at two points in time under sustained load and diff them — objects that keep growing in count/retained size across snapshots are leak candidates. Common root causes: event listeners/callbacks never removed, caches with no eviction policy or size bound, closures unintentionally retaining large objects, connections/handles opened but never closed. Tools follow the same per-ecosystem pattern as CPU profiling (Chrome DevTools heap snapshots / `clinic heap` for Node, JFR/heap dump + Eclipse MAT for Java, `tracemalloc`/`memory_profiler` for Python, `pprof` heap profile for Go).

### Event loop lag
Relevant specifically to single-threaded, event-loop-based runtimes (Node.js and similar). If any single operation blocks the event loop (synchronous CPU-heavy work, a synchronous file read), *every other* concurrent request is delayed, because there's only one thread servicing the queue. Measure "event loop lag" (the delay between scheduling a timer/callback and it actually running) — a rising lag under load indicates something is blocking the loop. Fix by moving CPU-heavy work off the main thread (worker threads/a job queue processed by separate workers) or by chunking long synchronous operations. This class of problem does not apply the same way to multi-threaded/multi-process runtimes, where one slow request doesn't block unrelated requests on other threads.

### The N+1 query problem
Occurs when code fetches a list of N parent records, then loops over them issuing one additional query per parent to fetch related data — resulting in 1 + N queries where 1 or 2 would do. Example: fetch 50 orders, then for each order separately query its line items (51 queries total).

**Detecting it**: enable query logging in a dev/staging environment and count queries per request; or use an APM tool that shows "queries per request" or a span waterfall — a long flat series of near-identical queries is the signature.

**Fixing it**:
- **Eager loading**: fetch the related data in the same query via a JOIN, or via your ORM's eager-load/`include`/`prefetch_related`-style mechanism, so related rows come back alongside parents in one round trip.
- **Batching**: if a join isn't natural, issue one query that fetches all related rows for all parent IDs at once (`WHERE order_id IN (...)`) and assemble in memory, instead of one query per parent.

### Detecting slow DB queries
Most databases support a **slow query log** (or equivalent): queries exceeding a configured duration threshold get logged with their execution time and plan info (MySQL's slow query log, Postgres's `log_min_duration_statement`, SQL Server's Query Store). Enable this in production with a sane threshold (e.g., >200ms), review regularly, and use `EXPLAIN`/`EXPLAIN ANALYZE` on flagged queries to find missing indexes or bad query plans.

### Connection pool sizing
Pools should be sized based on: number of app instances × desired concurrent DB connections per instance, bounded by the database's max connection limit (databases degrade sharply when connection count is too high due to context-switching/memory overhead). A common starting formula (from Postgres/pgbouncer guidance) is roughly `connections = ((core_count * 2) + effective_spindle_count)` as a per-node starting point — but always validate with load testing rather than trusting a formula blindly. Pool too small → requests queue waiting for a connection (latency spikes under load); pool too large → database itself becomes the bottleneck. Watch pool utilization and queue-wait-time metrics, not just raw connection count.

### Batch processing vs streaming
- **Batch**: collect data over a window, then process it all at once (nightly ETL, end-of-day reports). Simpler to reason about and debug, higher latency (data isn't available until the batch runs), efficient for bulk operations.
- **Streaming**: process each event as it arrives (real-time fraud detection, live dashboards). Lower latency, but more operationally complex (ordering, exactly-once-effect processing, backpressure handling as discussed in Group 11).
- Choose based on how fresh the consumer actually needs the data to be — don't default to streaming for its own sake; most reporting use cases are well served by batch.

### Compression
Use gzip or brotli for HTTP response compression on text-based payloads (JSON, HTML, CSS, JS) — brotli generally compresses better than gzip at equivalent settings but costs more CPU to compress (less relevant if you precompress static assets at build time and serve the compressed version directly). Don't compress already-compressed content (images, video, zip files) — it wastes CPU for negligible/no size benefit. Enable at the reverse proxy/CDN layer so the application doesn't need to handle it per-request.

### Horizontal vs vertical scaling
- **Vertical scaling** (scale up): bigger machine (more CPU/RAM). Simple, no architecture changes needed, but has a hard ceiling (biggest available instance) and a single point of failure (still one machine).
- **Horizontal scaling** (scale out): more machines running the same service behind a load balancer. Requires the service to be stateless (or state externalized to a shared store), but scales further and improves availability (one instance dying doesn't take down the service). Prefer horizontal for anything user-facing and expected to grow; vertical is a fine quick fix for a stateful bottleneck (e.g., bump a database's RAM) while you plan a more durable fix (read replicas, sharding).

### Load balancing basics
- **Round robin**: cycle through instances in order — simple, assumes uniform request cost and instance capacity.
- **Least connections**: route to the instance with the fewest active connections — better when request processing time varies.
- **Health-check-based routing**: the load balancer continuously polls each instance's health endpoint and removes unhealthy instances from rotation automatically, re-adding them once healthy again — this is what actually makes horizontal scaling fault-tolerant, not just load-distributing.

### Capacity planning
Don't guess future capacity needs — derive them: run load tests at increasing levels to find the current system's breaking point and the resource utilization (CPU/memory/DB connections) at various traffic levels, then extrapolate using actual observed growth rate in production traffic. Re-run this periodically (quarterly, or before known traffic events) rather than once and forgetting it — code changes and data growth shift the ceiling over time.

---

## 14. DevOps & Infrastructure

### Linux fundamentals for a solo engineer
- **Process management**: `ps aux`, `top`/`htop` to see running processes and resource use; `kill`/`kill -9` to stop a process by PID; `nohup`/`&` or (better) a proper process supervisor for anything long-running.
- **systemd basics**: define a service in `/etc/systemd/system/myapp.service` with `[Unit]`, `[Service]` (`ExecStart`, `Restart=always`, `User=`), and `[Install]` sections; then `systemctl enable --now myapp`, `systemctl status myapp`, `journalctl -u myapp -f` to tail its logs. This gives you auto-restart on crash and auto-start on boot without a custom script.
- **Log locations**: `/var/log/` for system logs (`syslog`, `auth.log`, per-service logs), `journalctl` for systemd-managed service logs, your application's own configured log path/stdout (captured by systemd or your container runtime).
- **Disk/memory monitoring**: `df -h` (disk space by filesystem), `du -sh *` (what's consuming space in a directory), `free -h` (memory usage), `iostat`/`vmstat` for I/O and overall system pressure.

### Containerization with Docker
**Production-grade Dockerfile** — multi-stage build concept: use one stage with full build tooling (compilers, dev dependencies) to produce build artifacts, then copy only the artifacts into a minimal final runtime image — keeps the shipped image small and free of build-time tooling/secrets.

```dockerfile
# illustrative — same pattern applies to Go, Java, Python, .NET, etc.
FROM node:20 AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:20-slim
WORKDIR /app
RUN useradd --no-create-home appuser
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
USER appuser
HEALTHCHECK --interval=30s --timeout=3s CMD curl -f http://localhost:3000/health || exit 1
CMD ["node", "dist/main.js"]
```

- **`.dockerignore`**: exclude `.git`, `node_modules` (if installed in-container), local env files, test artifacts — keeps build context small and prevents accidentally baking secrets/dev files into the image.
- **Non-root user**: never run the container process as root (`USER appuser` as above) — limits blast radius if the container is compromised.
- **`HEALTHCHECK` instruction**: tells Docker (and orchestrators reading the same signal) how to probe the container's actual health, not just "is the process alive" — a hung-but-running process still fails the check and gets restarted/removed from rotation.

### Docker Compose
For local development and small-scale production, define all services (app, database, cache, reverse proxy) in one `docker-compose.yml` with explicit dependencies (`depends_on`, ideally with `condition: service_healthy` tied to each service's healthcheck), named volumes for persistent data, and an isolated network per project. Good up to "one or a few machines"; once you need multi-machine scheduling, rolling deploys, or auto-healing across hosts, that's the signal to consider an orchestrator.

### Reverse proxy
A reverse proxy sits in front of your application and handles: **TLS termination** (decrypts HTTPS so your app only deals with plain HTTP internally), **routing** (path/host-based routing to different backend services), **rate limiting** (reject/delay excessive requests per client before they reach the app), and often static file serving/compression. Nginx (mature, highly configurable, manual TLS cert management or paired with Certbot) and Caddy (simpler config, automatic TLS via Let's Encrypt out of the box) are the two most common choices — Caddy is the lower-ops-overhead default for a solo engineer; Nginx when you need its specific advanced features or already know it well.

### DNS basics
- **A record**: maps a hostname directly to an IPv4 address.
- **CNAME record**: maps a hostname to another hostname (alias) — useful for pointing a subdomain at a managed service's hostname that may change its underlying IP.
- **Propagation**: DNS changes aren't instant — resolvers cache records for the duration of the record's TTL; lower the TTL in advance of a planned change (e.g., to 300s) if you need the change to take effect quickly, then raise it back afterward.

### HTTPS/TLS
Use automatic certificate issuance/renewal rather than manual certificate management: **Let's Encrypt** via **Certbot** (works with Nginx/Apache, free, auto-renews via a cron/systemd timer) or **Caddy's built-in automatic TLS** (zero-config — Caddy obtains and renews certificates itself). Always terminate TLS at the edge (reverse proxy/load balancer) and verify renewal actually runs (a lapsed cert is a classic self-inflicted outage).

### CI/CD pipeline structure
A standard pipeline, regardless of provider (GitHub Actions, GitLab CI, Jenkins, CircleCI), runs these stages in order, failing fast at the earliest possible stage:
1. **Lint** — static analysis/style checks; fastest, cheapest, catches the most trivial issues first.
2. **Test** — unit tests, then integration tests; gate merges on this passing.
3. **Build** — compile/bundle the application, build the container image.
4. **Deploy** — push the built artifact to the target environment, typically with a manual approval gate before production.

Keep each stage's job fast and parallelizable where possible (split test suites across runners); a slow pipeline erodes the habit of running it before merging.

### Environment management
Follow 12-factor app config principles: configuration (DB URLs, API keys, feature flags, timeouts) lives in environment variables, not hardcoded in source or baked into the build artifact — the same build artifact should be deployable to dev/staging/prod by only changing its environment config, never by rebuilding with different hardcoded values.

### Secret injection
Never commit secrets to git, even in a private repo (history persists, access control is easy to get wrong, and leaks happen via forks/CI logs). 
- **Small scale**: `.env` file, listed in `.gitignore`, loaded by the app/process manager at startup; share secrets between teammates via a password manager or encrypted channel, never via chat/email in plaintext.
- **Larger scale**: a dedicated secrets manager (Vault, AWS Secrets Manager, GCP Secret Manager, or your CI provider's encrypted secrets store) that provides access control, rotation, and audit logging — worth adopting once you have multiple services, multiple environments, or compliance requirements.

### Infrastructure as code (IaC)
Define infrastructure (servers, networks, DNS records, managed databases) in version-controlled config files (Terraform, Pulumi) instead of manual console clicks, so infrastructure changes are reviewable, repeatable, and reproducible in a disaster-recovery scenario. **When it's worth it for a solo dev**: once you have more than one environment (staging + prod) that need to stay in sync, or infrastructure complex/valuable enough that "I forgot how I configured that" would hurt. **When it's overkill**: a single small server running a Compose stack, early-stage prototype — manual setup with good documentation (or a simple provisioning script) is faster and the IaC tooling overhead isn't paid back yet. Adopt it as the project's infrastructure surface grows, not up front by default.

### Deployment strategies
- **Rolling deployment**: replace instances with the new version gradually, a few at a time, while the rest keep serving traffic — no downtime, simple, but a bad deploy affects some users before you notice and roll back; the most practical default for a small team.
- **Blue-green deployment**: run two full environments (blue = current, green = new); switch all traffic over at once (via load balancer/DNS) once green is verified healthy; instant rollback by switching back. Costs double the infrastructure during the switch window.
- **Canary deployment**: release the new version to a small percentage of traffic/users first, monitor error rates/latency, then gradually ramp to 100% if healthy. Best risk reduction, but needs good metrics/monitoring to make the ramp decision confidently — more operational sophistication required than a small team may have set up yet.
- **Practical recommendation for a small team**: rolling deployment as the default, adding canary analysis once you have the observability (Group 15) to support it.

### Rollback strategy
Must exist *before* you need it, not improvised during an incident:
- **Tagged releases**: every deploy corresponds to an immutable, identifiable artifact (git tag, container image tag/digest) — never deploy from a moving branch pointer you can't reproduce later.
- **A documented, tested rollback command**: know, in advance, the exact command/pipeline step to redeploy the previous tagged artifact, and have actually run it at least once outside of a real emergency.
- **Database migration compatibility**: ensure migrations are backward-compatible for at least one version (the old code should still run against the new schema) so a code rollback doesn't require an simultaneous schema rollback — this is the detail most rollback plans miss.

### Container registry basics
A registry (Docker Hub, GitHub Container Registry, AWS ECR, GCP Artifact Registry) stores built container images, tagged by version, pulled by your deployment targets. CI builds the image, tags it (ideally with both a human-readable version and immutable digest), pushes to the registry, then the deploy step pulls that exact tag — keeping build and deploy as separate, reproducible stages (don't build directly on the production host).

### When Kubernetes is/isn't warranted
Warranted when: you run many services that need independent scaling, you need multi-region/multi-cloud portability, your team already has the operational expertise, or you're past the point where a few VMs with Compose can keep up with deployment frequency/scale demands. **Not warranted** for: a single service or a handful of services on one or a few machines, a small team without dedicated platform/ops capacity, early-stage products where iteration speed matters more than orchestration sophistication — the operational overhead (cluster upgrades, networking, RBAC, YAML sprawl) is a real ongoing cost that a managed simpler alternative (a PaaS, or a couple of well-configured VMs with Compose + a reverse proxy) often outweighs. Reach for Kubernetes when the scaling/operational problems it solves are problems you actually have, not preemptively.

### Cloud networking and firewall basics
- **Security groups / UFW**: a security group (cloud-provider-managed firewall, e.g., AWS Security Groups) or `ufw` (host-level firewall on Linux) restricts which ports/IPs can reach a machine — default-deny inbound, explicitly allow only the ports you need (443 for HTTPS, 22 for SSH ideally restricted to known IPs/VPN only, internal ports only reachable from internal network).
- **Network isolation**: place databases and internal services in a private subnet with no direct internet route, reachable only from the application tier's internal network — the reverse proxy/load balancer is the only component with a public-facing address.

---

## 15. Observability & Monitoring

### Structured logging
Emit logs as structured data (JSON) rather than free-text strings — this lets log aggregation tools parse, filter, and query fields reliably instead of regex-scraping text. Always include at minimum: `timestamp` (ISO 8601, UTC), `level` (debug/info/warn/error), `service` (which service emitted it), `request_id`/`correlation_id` (ties this log line to the specific request), plus contextual fields relevant to the event (`user_id`, `order_id`, `duration_ms`). 

```json
{"timestamp":"2026-12-10T14:32:01Z","level":"error","service":"checkout-api","request_id":"abc-123","message":"payment gateway timeout","order_id":"ord_789","duration_ms":5002}
```

### Log levels
- **DEBUG**: verbose, developer-only detail, disabled in production by default (or sampled) due to volume.
- **INFO**: normal operational events worth recording (request handled, job started/completed) — the default production level.
- **WARN**: something unexpected happened but the system recovered/continued (a retry succeeded, a fallback was used).
- **ERROR**: an operation failed and needs attention (unhandled exception, failed external call that wasn't recovered).
- **FATAL/CRITICAL** (where distinct from ERROR): the process cannot continue and is about to crash/exit.
Use ERROR sparingly enough that it reliably signals "something is actually wrong" — if routine, expected failures (e.g., a validation failure from bad user input) are logged as ERROR, the signal gets diluted and real errors get ignored.

### Request ID / correlation ID propagation
Generate a unique ID at the system's edge (API gateway/load balancer/first service to receive the request) if the client didn't supply one, then propagate it through every downstream call (HTTP header like `X-Request-Id` or `traceparent`, message metadata for async processing) and include it in every log line touched by that request. This is what lets you reconstruct the full path of one user's request across multiple services/logs after the fact — without it, correlating "what happened to this one request" across a distributed system is nearly impossible.

### Error tracking
Dedicated error-tracking tools (Sentry and similar exist for every major stack) follow a consistent integration pattern: install an SDK that hooks into your language's exception mechanism, capture unhandled exceptions automatically, and explicitly capture handled exceptions you still want visibility into (`captureException(err)`). Attach context before/at capture time: the current user (id, not PII where avoidable), request context (route, request_id), and **breadcrumbs** (a trail of recent events/actions leading up to the error, e.g., "DB query started," "cache miss," "external API called") so you can reconstruct what led to the failure without needing to reproduce it.

### Application metrics vs infrastructure metrics
- **Application metrics**: describe what your code is doing — request rate, error rate, latency percentiles, queue depth, business metrics (orders placed, signups completed), cache hit ratio.
- **Infrastructure metrics**: describe the underlying resources your code runs on — CPU utilization, memory usage, disk I/O, network throughput, container restart count.
Both matter and are complementary: infra metrics tell you if a machine is under strain; application metrics tell you if *users* are actually affected — a CPU spike with no latency/error impact may not need action, while rising error rate with flat CPU points to a logic/dependency problem, not a resource problem.

### Distributed tracing
A **trace** represents one request's full journey across all services it touched; a **span** represents one unit of work within that trace (one service call, one DB query, one function) with its own start time, duration, and metadata, nested under parent spans to show the call hierarchy. **OpenTelemetry (OTel)** is the vendor-neutral standard for generating and exporting traces (and metrics/logs) — instrument once with OTel SDKs/auto-instrumentation, then send to whichever backend you choose (Jaeger, Tempo, a vendor APM), avoiding lock-in to a single vendor's proprietary instrumentation format.

### Health check vs readiness check
- **Health/liveness check**: "is this process alive and not deadlocked?" — a failing liveness check tells the orchestrator to restart the container/process. Should be cheap and not depend on external systems (don't fail liveness just because a downstream dependency is slow — that causes unnecessary restarts that don't fix anything).
- **Readiness check**: "can this instance currently accept traffic?" — a failing readiness check tells the load balancer/orchestrator to stop routing new traffic here (without restarting it), useful during startup (still loading data/warming cache) or when a required dependency is temporarily unavailable. 
Orchestrators need both because they answer different questions and trigger different actions — conflating them (one `/health` endpoint used for both purposes) causes either unnecessary restarts or traffic sent to an instance that isn't actually ready.

### Uptime monitoring
External pinger services (hosted outside your own infrastructure, by design) periodically request your public endpoints from outside your network and alert if they're unreachable or slow — this catches failures your own internal monitoring can't see (DNS misconfiguration, your entire infrastructure/region being down, a certificate expiry blocking all access). Internal monitoring alone is blind to "is my system reachable from the outside world at all."

### Alerting design
- **Alert on symptoms, not causes**: alert on "p99 latency > 2s for 5 minutes" or "error rate > 1%" (user-facing symptoms), not on every individual possible cause ("CPU > 80%," "one pod restarted") — causes often self-resolve or don't actually affect users, and alerting on every one trains people to ignore alerts.
- **Avoiding alert fatigue**: every alert that fires should require a human action; if an alert routinely gets dismissed with no action taken, it's either miscalibrated (threshold wrong) or shouldn't be a page (should be a dashboard/log entry instead). Route by severity — page a human only for symptoms with real user impact; route lower-severity signals to a non-paging channel.

### SLI/SLO/SLA
- **SLI (Service Level Indicator)**: the actual measured metric, e.g., "the proportion of requests served in under 300ms."
- **SLO (Service Level Objective)**: the target for that indicator, e.g., "99.9% of requests under 300ms, measured over a rolling 30 days" — an internal goal that guides engineering tradeoffs.
- **SLA (Service Level Agreement)**: an externally-facing commitment (often contractual, with penalties) typically set looser than the internal SLO, e.g., "99.5% uptime guaranteed to customers" — giving buffer so that missing the internal SLO doesn't automatically mean breaching a customer contract.
Worked example: SLI = "% of HTTP requests completed in <300ms, measured monthly." SLO = "99.9% of requests meet this." At current traffic of ~10M requests/month, 99.9% allows ~10,000 slow requests per month before the SLO is breached — this is the **error budget**.

### Error budget
The error budget is simply "100% − SLO" expressed as an allowed quantity of failure (10,000 slow requests above, or ~43 minutes of downtime/month for a 99.9% uptime SLO). It changes team behavior by converting "should we ship this risky change?" from a subjective debate into a data-driven decision: if the error budget for the period is already exhausted, the team pauses risky deploys/feature launches and prioritizes reliability work until the budget recovers; if there's plenty of budget left, the team can move faster and take more risk. This gives a shared, objective language between product and engineering for the reliability-vs-velocity tradeoff.

### Incident response basics
- **Severity levels**: typically SEV1 (full outage/critical business function down, all-hands, page immediately) down to SEV3/4 (minor degradation, no customer impact, handled during business hours). Define concrete criteria per level in advance (e.g., "SEV1 = payment processing down" vs "SEV3 = non-critical admin page slow") so severity assignment during a real incident is fast and not debated in the moment.
- **Who gets paged**: on-call rotation for the owning service at minimum; SEV1 typically pages an incident commander role plus relevant service owners; define escalation paths in advance (if on-call doesn't ack within N minutes, escalate to secondary/manager).

### Root cause analysis
- **5 whys**: starting from the symptom, repeatedly ask "why did that happen?" until you reach a root cause rather than stopping at the first proximate cause (e.g., "the site went down" → "database ran out of connections" → "connection pool leaked" → "a retry loop didn't release connections on timeout" → "timeout handling wasn't tested under failure" — the last one is closer to the fixable root cause).
- **Timeline reconstruction**: build a precise, timestamped sequence of what happened (first symptom, alerts fired, actions taken, when it was resolved), pulling from logs/metrics/traces/chat logs — this both clarifies the actual cause (correlating what changed right before symptoms started, e.g., a deploy or config change) and documents the response for the postmortem.

### Postmortem structure
Always **blameless** — focus on systemic/process causes rather than individual blame, because blame suppresses the honest reporting needed to actually prevent recurrence. Standard template:
- **What happened** — factual timeline, no interpretation yet.
- **Impact** — concretely quantified (duration, number of users/requests affected, revenue impact if known).
- **Root cause** — the systemic cause(s) identified via the methods above, not "person X made a mistake."
- **Action items** — concrete, owned, and tracked follow-up tasks (each with an assignee and due date) that address the root cause, not just the symptom — e.g., not just "fix the bug" but "add timeout + test for this failure mode" and "add an alert that would have caught this sooner."
