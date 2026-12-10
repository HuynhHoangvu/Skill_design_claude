# OWASP ASVS 5.0 — Application Security Verification Standard (reference map)

ASVS is the standard to point Vu to for anything handling real user data, auth, or payments — more thorough and actionable than the OWASP Top 10 list, because it's organized as checkable requirements grouped by concern rather than a top-10 ranking of attack types. Use this file to know *which chapter* covers a concern you're reviewing or designing against; go to the official docs (github.com/OWASP/ASVS, or asvs.owasp.org) for the actual requirement text and verification level (L1/L2/L3) when a concrete check is needed — don't reproduce requirement text verbatim, summarize it.

## Chapter map (V1–V17)

| # | Chapter | Covers |
|---|---|---|
| V1 | Encoding & Sanitization | Injection prevention, output encoding, safe deserialization, unmanaged-code/memory safety |
| V2 | Validation & Business Logic | Input validation, business-logic abuse (e.g. skipping a workflow step, price manipulation), anti-automation (bot/abuse controls) |
| V3 | Web Frontend Security | Content-type handling, cookie setup, security headers (CSP, etc.), browser origin separation, subresource integrity |
| V4 | API & Web Service | Generic API hardening, HTTP message validation, GraphQL-specific, WebSocket-specific |
| V5 | File Handling | Upload validation, storage, download/serving of files safely |
| V6 | Authentication | Password security, general auth security, factor lifecycle/recovery, MFA, out-of-band auth, crypto-based auth, identity-provider auth |
| V7 | Session Management | Session fundamentals, timeout, termination, abuse defenses, federated reauthentication |
| V8 | Authorization | Authorization design, operation-level (resource-level) authorization — this is the "hiding a button isn't authorization" chapter |
| V9 | Self-contained Tokens | JWT/token source integrity and token content (claims) security |
| V10 | OAuth & OIDC | Client, resource server, authorization server, OIDC client/provider, consent management |
| V11 | Cryptography | Crypto inventory, implementation, encryption algorithms, hashing, random values, public-key crypto, in-use data crypto |
| V12 | Secure Communication | TLS guidance, HTTPS for external services, service-to-service comms |
| V13 | Configuration | Backend comms config, secrets management, preventing info leakage (stack traces, debug endpoints, etc.) |
| V14 | Data Protection | General and client-side data protection (PII, sensitive data at rest/in transit/in browser) |
| V15 | Secure Coding & Architecture | Security architecture, dependency management, defensive coding, safe concurrency |
| V16 | Security Logging & Error Handling | What to log, security-relevant events, log protection, safe error handling (no leaking internals to users) |
| V17 | WebRTC | TURN server, media, signaling security (only relevant if the project uses WebRTC) |

## How to use this with the rest of the skill

- Pair with `master-checklist.md` §06 (Auth/Authz) and §07 (App Security) — those sections are the quick version; this chapter map is where to go deeper on a specific concern.
- For a new project handling real user accounts: at minimum skim V6 (Authentication), V7 (Session), V8 (Authorization), V11 (Cryptography), V13 (Configuration/Secrets) before building the auth flow.
- For anything handling payments, financial, visa/immigration, or other sensitive personal data (matches Vu's RegenX balance work and his visa-client handbook work): V14 (Data Protection) and V16 (Logging) matter even on a small project — don't log PII, don't leak sensitive data in error responses.
- When reviewing an existing system for security gaps, use the chapter list above as a checklist of *areas* to ask about, then pull the actual requirement text from the official ASVS docs for the specific level (L1 = baseline, L2 = standard, L3 = high-assurance) that fits the project's risk.
