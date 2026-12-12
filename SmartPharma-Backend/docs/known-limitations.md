# Known Limitations

These are verified gaps in the current code, not a wish list copied from the
plan. Some are intentional scope cuts; some are operational risks.

## Authentication and sessions

- **Access tokens cannot be revoked early.** Logout, logout-all, session revoke,
  password reset, password change, and refresh-reuse detection revoke refresh
  tokens only. An access token remains usable until `ACCESS_TOKEN_TTL` expires.
- **No two-factor authentication.** `SUPER_ADMIN` has the same single-factor
  login as other users.
- **No account lockout beyond rate limiting.** Login has IP and IP+email
  limiters, but there is no permanent lock, CAPTCHA, or notification after
  repeated failures.
- **No maximum active session count.** A user can keep issuing refresh sessions
  until rows are revoked, expired, or cleaned up.
- **No signing-key rotation.** `ACCESS_TOKEN_SECRET` is a single HS256 secret.
- **No refresh-token cleanup job.** Expired and revoked rows remain until a
  future process deletes them.
- **No CSRF synchronizer token.** CSRF defense relies on httpOnly cookies, a
  path-scoped refresh cookie, SameSite, CORS, and origin checks.
- **Session revoke lacks an origin check.** `DELETE /api/v1/auth/sessions/:id`
  uses bearer auth but not `requireTrustedOrigin`, unlike the other cookie-auth
  endpoints.
- **Authentication bodies strip unknown fields.** Register, login, refresh,
  logout, OTP, and Google schemas are plain Zod objects; they do not use
  `.strict()` like the Phase 6/7 pharmacy and member schemas.
- **Email verification defaults off in code.** `src/config/env.ts` defaults
  `REQUIRE_EMAIL_VERIFICATION` to `false`; `.env.example` sets it to `true`.
  Production must set it explicitly.
- **Email uniqueness is case-sensitive in PostgreSQL.** Application writes
  lowercase the email, but a direct database insert with mixed case could create
  a duplicate identity.
- **No email-change flow.** The `EMAIL_CHANGE` enum value exists but no route
  uses it.
- **No password complexity or breached-password check.** The rule is length
  (minimum 10) plus the bcrypt 72-byte cap.
- **No password history or forced rotation.**
- **Google-only users have no password until reset.** This is intentional, but
  it means they cannot unlink Google first.
- **Google login is ID-token only.** There is no server-side Google token
  refresh, offline access, or Google Workspace domain restriction.

## Authorization and tenancy

- **No PostgreSQL Row Level Security.** Tenant isolation is enforced by
  middleware and repository filters. A missing `pharmacy_id` filter in future
  code would be a cross-tenant bug.
- **No ownership transfer.** The last active owner is protected, but there is no
  route to promote another member to OWNER and step down.
- **No pharmacy suspension route.** `SUSPENDED` exists in `pharmacy_status` and
  tenant middleware rejects it, but no endpoint sets it.
- **`PENDING` membership status is unused.** Current routes create `ACTIVE`
  memberships; the schema default remains `PENDING`.
- **`SUPER_ADMIN` has no tenant bypass.** This is intentional, but it means a
  platform admin cannot inspect a pharmacy through tenant routes unless they
  also hold a membership.
- **Four pharmacy roles only.** There is no custom role or granular permission
  table.
- **No domain endpoints for PHARMACIST or INVENTORY_MANAGER.** They currently
  have tenant read access and self-service leave, but no inventory or
  dispensing surface exists yet.
- **No bulk member or invitation operations.**
- **No pagination or search for members or pending invitations.** Both lists
  return all rows; the pending invitation cap is 20.

## Invitations and members

- **No invitation resend.** The raw token is only in the email. If delivery
  fails, the API returns `201` with `emailSent: false`, but the token cannot be
  retrieved. Revoke and recreate the invitation.
- **No invitee auto-registration.** The invitee must already have a verified
  account before accepting.
- **No invitation history endpoint.** The list endpoint returns only `PENDING`
  rows; accepted, revoked, and expired rows are not listed.
- **No ownership transfer.** Covered above, but it is the main member-management
  gap.
- **Membership removal is a hard delete.** There is no soft-delete/undo window.
  Removed users can be reinvited.
- **No notification when a member is removed or suspended.**
- **No per-invitation message or custom expiry.** Expiry is
  `INVITATION_TTL_DAYS` for the whole deployment.
- **Invitation email failure is not retried.** SMTP errors are logged only.

## Pharmacies

- **No approval/rejection email.** `pharmacy.approved` and
  `pharmacy.rejected` are audited, but the owner is not notified.
- **No document upload.** The license number is a string; there is no license
  file or verification workflow.
- **No slug customization.** Slugs are generated and immutable.
- **Pending cap of three.** A user cannot create a fourth pending pharmacy,
  including while resubmitting another rejected pharmacy.
- **Resubmit only for `REJECTED` pharmacies.** A pending or active pharmacy
  cannot be resubmitted.
- **No pharmacy delete or archive.**
- **Admin list is the only platform-wide pharmacy view.** There is no reporting,
  metrics, or bulk review.
- **No owner transfer or co-owner bootstrap beyond invitations.** OWNER cannot
  be invited.

## Email and external services

- **Console mail is development-only.** Production validation rejects
  `MAIL_DRIVER=console`, but there is no outbox, retry queue, or delivery
  receipt.
- **SMTP failure does not roll back the business change.** OTP and invitation
  rows remain after a failed send.
- **No live Google/SMTP verification in the test suite.** Google verification and
  mail delivery are mocked at module boundaries.
- **No email templates for approval/rejection or member changes.**

## Operations and observability

- **No graceful shutdown.** `src/server.ts` calls `app.listen` but installs no
  SIGTERM/SIGINT handler; the database pool and Redis client are not closed on
  process shutdown.
- **Health check is process-only.** `/api/health` reports uptime and timestamp;
  it does not probe PostgreSQL or Redis.
- **No cleanup jobs.** Expired refresh tokens, OTP rows, and old audit rows have
  no scheduled deletion.
- **No audit retention or export policy.** `audit_logs` grows without a retention
  window or external sink.
- **No metrics or tracing.** Logs are structured, but there are no Prometheus
  metrics, OpenTelemetry spans, or alert rules.
- **No rate limit on every endpoint.** Sessions, `/auth/me`, admin review, and
  most tenant reads have no limiter.
- **Redis outage fallback is per process.** Without a shared Redis, counters are
  not shared across instances and reset on restart.
- **No CI, lint script, coverage gate, dependency scanning, or container build.**
  `pnpm check`, `pnpm test`, and Prettier are manual.
- **No OpenAPI/Swagger output.** The contract is this Markdown documentation and
  the `.http` collections.
- **No idempotency keys.** Retrying a create request can create a second
  pharmacy, invitation, or member action subject to the normal conflict rules.
- **No API version beyond `v1`.**

## Data and documentation

- **DBML is incomplete.** `docs/database/schema.dbml` is generated by
  `drizzle-dbml-generator` and does not represent check constraints or partial
  index predicates. The SQL migrations are authoritative.
- **`otp_codes.consumed_at` is unused.** The service deletes successful codes
  instead of marking them consumed.
- **`users.password_hash` is nullable** for Google-only accounts; callers that
  assume a string must handle `NULL`.
- **No soft deletes for pharmacies or users.**
- **No cross-tenant reporting.** Admin review can list all pharmacies, but there
  is no platform reporting surface.
- **No RLS or database role separation.**

## Deployment-specific items to verify

These cannot be established from the repository alone:

- `TODO: verify`: live SMTP delivery, Google client configuration, and
  cross-site cookie behavior in the actual frontend origin. Tests mock mail and
  Google, and the suite uses `http://allowed.test`.
- `TODO: verify`: the production reverse-proxy depth for `TRUST_PROXY` and the
  exact `CORS_ORIGINS`, cookie domain, and `COOKIE_SECURE` values.
- `TODO: verify`: the deployment's Redis topology and whether all instances
  share the same `REDIS_URL`.
- `TODO: verify`: the production `NODE_ENV`, `REQUIRE_EMAIL_VERIFICATION`, and
  rotation/backup policy for `ACCESS_TOKEN_SECRET` and `OTP_HMAC_SECRET`.

## Related documents

- [Security](security.md)
- [Decisions](decisions.md)
- [Architecture](architecture.md)
- [Testing](testing.md)
