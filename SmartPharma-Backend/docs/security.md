# Security

This document describes the controls that are actually implemented. The
residual risks are listed at the end and in
[known-limitations.md](known-limitations.md).

## Credentials

- Passwords are hashed with bcrypt cost 12.
- Registration and reset require at least 10 characters and at most 72 UTF-8
  bytes. Login accepts a non-empty password up to 72 characters.
- Email is trimmed and lowercased on registration, login, OTP, Google, and
  invitation paths.
- Password login uses a fixed dummy bcrypt hash when the account is missing or
  has no local password, so timing and error text do not reveal account
  existence.
- Inactive users receive the same `401 INVALID_CREDENTIALS` response on password
  login.
- A Google-only user (`password_hash = NULL`) cannot use password login until a
  password is set through the reset flow.

## Tokens

### Access tokens

- HS256 JWT signed with `ACCESS_TOKEN_SECRET`.
- Payload contains `sub`, `type: "access"`, `iat`, `exp`, `iss`, `aud`.
- Verification restricts the algorithm, issuer, audience, subject type, and
  required timestamps.
- TTL is `ACCESS_TOKEN_TTL`, default 15 minutes.
- Tokens are returned in JSON and are expected to be kept in memory by the
  client. The API does not set an access-token cookie.

### Refresh tokens

- Opaque `rt_` token from 48 random bytes, base64url encoded.
- Only a SHA-256 hash is stored.
- Rotation is strict: replaying an already-rotated token revokes all active
  refresh tokens for the user and returns `401 REFRESH_TOKEN_REUSE`.
- Logout and logout-all revoke refresh tokens.
- Session listing never returns token hashes.
- Password reset revokes every refresh token.
- Password change revokes every other refresh token and keeps the presented
  current session when one is supplied.

### What is not revoked immediately

Access tokens are stateless. Logout, logout-all, password reset, session
revocation, and refresh-token reuse detection do not invalidate an already-issued
access token. It remains usable until `exp`. Per-request user and tenant checks
still catch `is_active = false`, suspended memberships, and removed memberships.

## Cookies and CSRF

The refresh cookie is:

- `HttpOnly`.
- `Secure` when `COOKIE_SECURE=true` (default in production).
- `SameSite=Lax` by default; configurable to `strict` or `none`.
- Scoped to `Path=/api/v1/auth`.
- Named `REFRESH_COOKIE_NAME`, default `sp_refresh`.
- Given a `Max-Age` equal to the refresh TTL.

CSRF defense is layered:

- Refresh tokens are not readable by JavaScript.
- The cookie is path-scoped to auth routes.
- `requireTrustedOrigin` rejects a present `Origin` that is not in
  `CORS_ORIGINS` for Google sign-in/link/unlink, refresh, logout, logout-all,
  password reset, and password change.
- CORS uses an explicit allowlist with `credentials: true`; it does not use `*`.

There is no synchronizer CSRF token. The session-revoke route
(`DELETE /api/v1/auth/sessions/:id`) does not currently use
`requireTrustedOrigin`. See [known-limitations.md](known-limitations.md).

CORS allows requests with no `Origin` header. That is intentional for
non-browser clients and `.http` tools; bearer-authenticated requests do not rely
on cookies for authorization.

## OTP security

- Six digits from `crypto.randomInt`.
- Stored as HMAC-SHA256 with `OTP_HMAC_SECRET`, not plaintext.
- Compared with `timingSafeEqual`.
- TTL `OTP_TTL_MINUTES`, default 10.
- Maximum `OTP_MAX_ATTEMPTS`, default 5.
- Resend cooldown `OTP_RESEND_SECONDS`, default 60.
- One live code per user and purpose.
- A new code resets attempts to zero on the existing row.
- Success, expiry, and attempt exhaustion delete the row.
- Verification and reset return `OTP_INVALID` for unknown accounts, so account
  existence is not disclosed.
- Forgot-password always returns `202`; a cooldown silently skips sending.
- Resend returns `202` for unknown, inactive, and already-verified accounts.

## Invitation security

- Invitation tokens are opaque `inv_` values from 32 random bytes.
- Only the SHA-256 hash is stored.
- The raw token exists only in the invitation email and the accept request body.
- Create responses never include the token or hash.
- Tokens are single-use; acceptance is atomic and locks the invitation row.
- The invited email must match the authenticated user's normalized email.
- Acceptance requires a verified email.
- Invitation roles never include `OWNER`; validation and a database check both
  enforce it.
- An invitation that expires or is revoked cannot be accepted.
- Email delivery failure returns `201` with `emailSent: false`; the invitation
  remains pending, but the token is only in the failed email. Revoke and
  recreate it.

## Google security

- Only Google ID tokens are accepted; access and refresh tokens are not stored.
- The token is verified with `GOOGLE_CLIENT_ID` as the audience.
- The Google email must be verified.
- An unverified local account with the same email is not auto-linked. This is a
  pre-hijacking defense.
- A Google subject already owned by another user cannot be linked.
- Explicit linking requires the Google email to match the local account.
- A Google-only user cannot unlink the only credential.
- Link, signup, and unlink events are audited; normal Google logins are not.

## Rate limiting

`RATE_LIMIT_ENABLED` defaults to `true`. Every limiter returns
`429 RATE_LIMITED` with a `Retry-After` header. When Redis is configured, the
limiter uses Redis with a per-process memory insurance limiter; when Redis is
absent, it uses memory.

| Limiter                      | Key         | Points / window | Block  |
| ---------------------------- | ----------- | --------------: | ------ |
| Login per IP                 | IP          |        20 / 60s | 1 hour |
| Login per IP + email         | IP + email  |         5 / 60s | 1 hour |
| Register                     | IP          |         5 / 60s | none   |
| Refresh                      | IP          |        30 / 60s | none   |
| OTP verify                   | IP          |        10 / 60s | none   |
| OTP resend                   | IP + email  |         5 / 60s | none   |
| Forgot password              | IP + email  |         5 / 60s | none   |
| Reset password               | IP          |         5 / 60s | none   |
| Google endpoints             | IP          |        10 / 60s | none   |
| Pharmacy create/resubmit     | User id     |        5 / hour | 1 hour |
| Invitation create (user)     | User id     |       10 / hour | 1 hour |
| Invitation create (pharmacy) | Pharmacy id |       30 / hour | 1 hour |
| Invitation accept            | User id     |       10 / hour | 1 hour |

Ordering matters:

- Login's per-IP limiter runs before validation; the per-IP+email limiter runs
  after validation.
- Register, refresh, OTP verify, reset, and Google limiters run before
  validation, so malformed requests consume those budgets.
- OTP resend, forgot password, pharmacy create/resubmit, and invitation
  limiters run after validation, so invalid bodies do not consume their budget.

The OTP resend cooldown is a separate check and returns
`429 OTP_RESEND_COOLDOWN` rather than `RATE_LIMITED`.

Without Redis, limits are per process and reset on restart. Multiple instances
without Redis do not share counters. Production validation requires `REDIS_URL`
when rate limiting is enabled.

## HTTP hardening

- `helmet()` sets security headers.
- `compression()` is enabled.
- `express.json({ limit: "100kb" })` limits bodies.
- `x-powered-by` is disabled.
- `trust proxy` is configured from `TRUST_PROXY`; set it correctly behind a
  reverse proxy so `req.ip` and rate-limit keys are accurate.
- CORS is an explicit allowlist; `credentials: true`; allowed request headers
  are `Content-Type`, `Authorization`, and `X-Pharmacy-Id`; `Retry-After` is
  exposed.
- Unknown routes return JSON `404`.
- Invalid JSON returns `400 INVALID_JSON`; oversized bodies return
  `413 PAYLOAD_TOO_LARGE`.
- Stack traces are returned only outside production.

## Validation and error handling

- Zod parses `{ body, query, params }` before controllers read values.
- Validation failures return `400 VALIDATION_ERROR` with a `details` array of
  `{ field, message }`.
- Phase 6 and 7 schemas use `.strict()`, so unknown fields are rejected.
  Authentication schemas are plain Zod objects, so unknown fields are stripped
  rather than rejected.
- Controllers do not catch errors; Express 5 forwards rejected promises.
- `CustomError` controls the status and code. Unknown errors become
  `500 INTERNAL_ERROR`; production hides the original message.
- `Retry-After` is set through `CustomError` headers.

## Logging and audit

Pino redacts:

- `req.headers.authorization`
- `req.headers.cookie`
- `res.headers['set-cookie']`
- passwords and current/new passwords
- access and refresh tokens
- OTP codes (`req.body.code`)
- invitation tokens (`req.body.token`, `*.token`)

`pino-http` logs method, URL, and status, plus user id and tenant id when they
are set. `/api/health` is excluded. Errors log the stack server-side; the
response includes it only outside production.

`audit_logs` is for security-relevant state changes, not every request:

- `auth.email.verified`
- `auth.password.reset`
- `auth.password.changed`
- `auth.refresh.reuse_detected`
- `auth.google.signup`
- `auth.google.linked`
- `auth.google.unlinked`
- `pharmacy.created`
- `pharmacy.resubmitted`
- `pharmacy.approved`
- `pharmacy.rejected`
- `pharmacy.invitation.created`
- `pharmacy.invitation.revoked`
- `pharmacy.invitation.accepted`
- `membership.role_changed`
- `membership.suspended`
- `membership.reactivated`
- `membership.removed`
- `membership.left`
- `user.promoted.super_admin` (script)

Audit metadata never includes passwords, OTP codes, raw tokens, token hashes, or
raw request bodies. Audit rows use `ON DELETE SET NULL` for actor and pharmacy,
and keep target ids/emails in metadata so removal events survive hard deletes.

## Secrets and production checks

- `ACCESS_TOKEN_SECRET` and `OTP_HMAC_SECRET` must be at least 32 characters.
  Non-production has warning fallbacks; production does not.
- The fallback secrets are explicitly marked as unsafe and log a warning.
- Production rejects `MAIL_DRIVER=console`.
- Production requires `SMTP_HOST` when SMTP is selected.
- Production requires `REDIS_URL` when rate limiting is enabled.
- Production requires at least one CORS origin.
- `.env` and `http-client.private.env.json` are gitignored. Never commit tokens,
  Google ID tokens, or SMTP credentials.
- The seeded `Dev123456!` password and Docker Compose database credentials are
  development-only.

## Residual risks

- No Row Level Security; tenant isolation depends on application code.
- No CSRF synchronizer token; relies on SameSite, path-scoped cookies, CORS, and
  origin checks. Session revoke lacks an origin check.
- No 2FA, HIBP check, account lockout beyond rate limiting, maximum session cap,
  or signing-key rotation.
- Access tokens cannot be revoked before expiry.
- `REQUIRE_EMAIL_VERIFICATION` defaults to `false` in code; set it to `true` in
  production.
- Email uniqueness is case-sensitive at the database level; application writes
  normalize case.
- Authentication request bodies strip unknown fields instead of rejecting them.
- No audit retention or export policy, and no centralized alerting.
- No CI, linting, dependency scanning, or coverage gate.
- Redis memory fallback is per process.

## Related documents

- [Authentication](authentication.md)
- [Authorization](authorization.md)
- [Multi-tenancy](multi-tenancy.md)
- [Known limitations](known-limitations.md)
