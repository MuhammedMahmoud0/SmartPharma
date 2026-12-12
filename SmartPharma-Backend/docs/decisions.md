# Decisions

These records describe the decisions that shape the current code. The original
design history is in
[../.agents/plans/authentication.md](../.agents/plans/authentication.md); where
the plan and the code differ, the code is the current contract.

## ADR-001 — Modular monolith

**Decision:** One Express 5 process, one PostgreSQL database, optional Redis,
and feature modules with `routes → controller → service → repository`.

**Why:** The domain is small enough for one deployable unit, and the module
boundaries keep auth, pharmacies, invitations, members, and admin independent
without distributed-system overhead.

**Consequence:** No worker process, message queue, or separate auth service. A
future inventory module should follow the same internal layering.

## ADR-002 — Drizzle and checked-in SQL migrations

**Decision:** PostgreSQL schema lives in Drizzle TypeScript, migrations are
generated into `src/db/migrations/`, and production-like changes go through
`db:generate` then `db:migrate`.

**Why:** Type-safe queries, explicit SQL review, and a migration history that can
be replayed in tests and deployments.

**Consequence:** `db:push` is not the normal workflow. Migrations are immutable
once applied. DBML is a generated snapshot, not the source of truth.

## ADR-003 — Short access JWT plus opaque rotating refresh token

**Decision:** Access tokens are HS256 JWTs with a short TTL and no roles or
tenant ids. Refresh tokens are opaque random values whose SHA-256 hashes are
stored. Refresh rotates the token.

**Why:** Stateless access verification keeps requests cheap; opaque refresh
tokens can be revoked immediately and do not expose claims.

**Consequence:** Access tokens cannot be revoked before expiry. Logout and
password changes only revoke refresh tokens. Clients must handle token expiry and
single-flight refresh.

## ADR-004 — Refresh cookie with a development body fallback

**Decision:** The refresh token is delivered in an httpOnly cookie scoped to
`/api/v1/auth`. Outside production, refresh and logout also accept the token in
the body.

**Why:** Browsers get a safer delivery channel; `.http` collections and tests can
replay tokens without a cookie jar.

**Consequence:** Production ignores body tokens. Cookie configuration must be
correct for the deployment domain and scheme. A stale cookie takes precedence
over a body token.

## ADR-005 — Strict refresh reuse detection

**Decision:** If a revoked refresh token that has a `replaced_by_token_id` is
presented, revoke every active refresh token for that user and return
`401 REFRESH_TOKEN_REUSE`.

**Why:** A replayed rotated token is evidence of theft or a broken client. A
grace window would let an attacker and the legitimate client both continue.

**Consequence:** Concurrent refresh requests from the same client can revoke the
whole session family. Clients must serialize refresh calls.

## ADR-006 — Email OTP for verification and reset

**Decision:** Six-digit codes are generated with `crypto.randomInt`, stored as
HMAC-SHA256 digests, compared in constant time, and limited by TTL, attempts, and
a resend cooldown. Successful use deletes the row.

**Why:** OTP is simple for the current product and works without a frontend link
handler. Hashing prevents a database leak from exposing live codes.

**Consequence:** `otp_codes.consumed_at` remains unused because successful codes
are deleted. There is no email-change flow yet, despite the reserved enum value.

## ADR-007 — Google ID-token flow only

**Decision:** The API accepts Google ID tokens, verifies them with
`GOOGLE_CLIENT_ID`, and never stores Google access or refresh tokens.

**Why:** The frontend already owns the Google consent flow; the backend only
needs proof of identity.

**Consequence:** No server-side Google token refresh or offline access. An
unverified local account with the same email is refused rather than auto-linked.
Explicit linking requires a verified Google email that matches the local email.

## ADR-008 — Tenant identity from a UUID header

**Decision:** Pharmacy-scoped requests send `X-Pharmacy-Id` as a UUID. The
middleware resolves an active membership and active pharmacy from the database.

**Why:** Stable ids survive slug changes, and a database lookup avoids trusting
tenant claims in the access token.

**Consequence:** Every tenant request performs an extra membership query. The
client must fetch memberships from `/auth/me` to build a switcher. Cross-tenant
resource ids return 404.

## ADR-009 — Application-enforced tenant isolation

**Decision:** Use one database and one application role; enforce isolation in
tenant middleware and repository filters. Do not use PostgreSQL Row Level
Security in the current phase.

**Why:** It keeps local setup, migrations, and admin review simple.

**Consequence:** A repository bug that omits `pharmacy_id` could cross tenants.
RLS or database roles remain a future hardening step.

## ADR-010 — Two role dimensions, with OWNER override and last-owner protection

**Decision:** Global roles (`USER`, `SUPER_ADMIN`) are separate from pharmacy
roles (`OWNER`, `ADMIN`, `PHARMACIST`, `INVENTORY_MANAGER`). OWNER passes the
ADMIN gate. No route assigns OWNER, and the last active owner cannot be removed,
suspended, demoted, or leave.

**Why:** Platform administration and pharmacy administration are different
concerns. A pharmacy must never be left ownerless by an ordinary mutation.

**Consequence:** Ownership transfer is deferred. ADMINs can manage only roles
strictly below ADMIN. `SUPER_ADMIN` does not bypass tenant membership.

## ADR-011 — Hashed, emailed, single-use invitations

**Decision:** Invitation tokens are random `inv_` values. Only SHA-256 hashes are
stored. The raw token appears only in the email and the accept body. Acceptance
locks the row and creates an active membership atomically.

**Why:** Email ownership is the invitation proof; hashing limits database-leak
impact; a single-use token avoids replay.

**Consequence:** The API cannot resend an invitation. If email delivery fails,
the token is lost and the invitation must be revoked and recreated. Invitees
must already have a verified account.

## ADR-012 — Inviter loss revokes pending invitations

**Decision:** Removing, suspending, or leaving a pharmacy revokes pending
invitations created by that member. Demotion below invite capability does the
same.

**Why:** An invitation is an exercise of the inviter's authority; once that
authority is gone, the pending offer should not outlive it.

**Consequence:** Invitations from other admins are unaffected. Revocation is
audited with `reason: "inviter_lost_access"`.

## ADR-013 — Hard-delete memberships, preserve audit context

**Decision:** Removing a member or leaving deletes the membership row. Audit rows
use `ON DELETE SET NULL` for actor and pharmacy and keep target user id/email in
metadata.

**Why:** A removed member should be re-invitable without a soft-delete state
machine, while security history must survive.

**Consequence:** Future domain rows must not reference membership ids. Audit
queries cannot rely on the target membership row still existing.

## ADR-014 — Redis rate limits with in-memory insurance

**Decision:** Rate limiters use Redis when `REDIS_URL` is set and a per-process
memory insurance limiter when Redis is unavailable or absent. Production
requires Redis when rate limiting is enabled.

**Why:** Shared counters are required for multiple instances; a Redis outage
should degrade protection rather than fail every auth request.

**Consequence:** Without Redis, limits are per process and reset on restart.
Login has both an IP and an IP+email limiter; the IP limiter has a one-hour block.

## ADR-015 — Central error and logging contract

**Decision:** Services throw `CustomError` subclasses. One error middleware maps
status, code, details, request id, and non-production stack. Pino redacts
credentials and tokens. Security state changes go to `audit_logs`.

**Why:** A stable error shape is easier for clients, and one redaction policy is
safer than per-route logging.

**Consequence:** Unexpected errors become `500 INTERNAL_ERROR` and hide details in
production. Audit is not a general request log; login successes/failures are
logger-only.

## ADR-016 — Real-database integration tests

**Decision:** Vitest and Supertest run against a real PostgreSQL database, with
serial files and module-level mocks only for email and Google verification.

**Why:** Transactions, unique constraints, row locks, and race behavior are part
of the contract and cannot be trusted with a fake database.

**Consequence:** Tests need a migrated `*_test` database and are slower than unit
tests. There is no coverage gate or CI yet.

## ADR-017 — Documentation from code, DBML generated

**Decision:** The repository README and `docs/` describe verified behavior. The
design plan is historical context. `docs/database/schema.dbml` is generated with
`pnpm docs:db`.

**Why:** The plan accumulated decisions and status notes that drifted from the
implementation; generated DBML avoids a second hand-maintained schema.

**Consequence:** The DBML is incomplete for check constraints and partial index
predicates. The SQL migrations and Drizzle schema remain authoritative.

## Related documents

- [Architecture](architecture.md)
- [Authentication](authentication.md)
- [Authorization](authorization.md)
- [Multi-tenancy](multi-tenancy.md)
- [Security](security.md)
- [Known limitations](known-limitations.md)
