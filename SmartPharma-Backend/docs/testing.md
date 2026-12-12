# Testing

## Stack and layout

The suite uses Vitest 5 with Supertest against the real Express app and a real
PostgreSQL test database. There is no mocking of Drizzle or the HTTP layer.
External email and Google token verification are mocked at the module boundary.

```text
tests/
├── setup.ts                    # environment and safety checks
├── auth.otp.test.ts            # verification, reset, password change
├── auth.google.test.ts         # Google sign-in, link, unlink, Google-only users
├── auth.sessions.test.ts       # refresh rotation, logout, session management
├── refresh-token.test.ts       # token format and hashing
├── rate-limit.test.ts          # limiter behavior and CORS/origin checks
├── rate-limit-insurance.test.ts# Redis-outage memory fallback
├── logger-redaction.test.ts    # token redaction paths
├── pharmacies.test.ts          # onboarding, review, resubmit, caps, rate limit
├── invitations.test.ts         # create/list/revoke/accept, schema guards, limits
└── members.test.ts             # member lifecycle, last owner, inviter revocation
```

Configuration: `vitest.config.mts` sets `environment: "node"`,
`setupFiles: ["./tests/setup.ts"]`, `fileParallelism: false`, and 30-second
`testTimeout` and `hookTimeout`. Files run serially because they share one
database and some rate-limit tests mutate the parsed `env` object.

## Test database

`tests/setup.ts` runs before the app is imported and enforces:

- `TEST_DATABASE_URL` is set.
- The database name ends in `_test`.
- `DATABASE_URL` is replaced with `TEST_DATABASE_URL`.
- `NODE_ENV=test`.
- `REQUIRE_EMAIL_VERIFICATION=false`.
- `RATE_LIMIT_ENABLED=false`.
- `CORS_ORIGINS=http://allowed.test`.
- `TRUST_PROXY=0`.
- `REDIS_URL` is removed.

These assignments happen before `src/config/env.ts` is parsed, so the app uses
the test values. Individual tests re-enable rate limiting where needed.

The tests do **not** apply migrations. Apply them once before running the suite:

```bash
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/smartpharma_test" \
    pnpm db:migrate
```

The invitation tests require migration `0002_pharmacy_invitations.sql` to be
applied. If the test database is stale, expect missing-table or missing-column
errors, not a useful test failure.

## Commands

| Command                                                                                        | Purpose                                       |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `TEST_DATABASE_URL="postgresql://postgres:postgres@localhost:5432/smartpharma_test" pnpm test` | Run the full suite once                       |
| `TEST_DATABASE_URL="..." pnpm test:watch`                                                      | Watch mode                                    |
| `TEST_DATABASE_URL="..." pnpm exec vitest run tests/auth.otp.test.ts`                          | Run one file                                  |
| `pnpm check`                                                                                   | Type-check `src/`, `tests/`, and config files |

The last recorded full run was **10 files and 140 passing tests**. There is no
coverage threshold, CI workflow, lint script, or mutation testing.

## File coverage

| File                           |   Tests | Focus                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------ | ------: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth.otp.test.ts`             |       9 | Email verification, audit, attempt limit, expiry, resend cooldown, reset revocation, password change keeping the current session, auth requirements                                                                                                                                                                                                                                                                                          |
| `auth.google.test.ts`          |      22 | Google-only signup, name/email normalization, existing-link login, verified auto-link, unverified conflict, inactive users, invalid token, untrusted origin, concurrent signup, explicit link/unlink rules, Google-only password access                                                                                                                                                                                                      |
| `auth.sessions.test.ts`        |       7 | Rotation and reuse-family revocation, missing/unknown tokens, idempotent logout, logout-all, session listing/current marker, cross-user delete denial, auth requirement                                                                                                                                                                                                                                                                      |
| `refresh-token.test.ts`        |       2 | `rt_` prefix, uniqueness, deterministic 64-character SHA-256 hash                                                                                                                                                                                                                                                                                                                                                                            |
| `rate-limit.test.ts`           |       4 | Sixth login attempt returns `429 RATE_LIMITED` with `Retry-After`; CORS allowlist; `X-Pharmacy-Id` header; untrusted-origin rejection                                                                                                                                                                                                                                                                                                        |
| `rate-limit-insurance.test.ts` |       1 | A failing Redis URL still reaches the in-memory insurance limiter and blocks login                                                                                                                                                                                                                                                                                                                                                           |
| `logger-redaction.test.ts`     |       1 | Request body and nested token redaction                                                                                                                                                                                                                                                                                                                                                                                                      |
| `pharmacies.test.ts`           |      31 | Creation, audit, verification gate, license conflicts, slug fallback/retry, https logos, strict fields, `/mine` isolation and rejection reason, pending tenant gate, update roles, admin filters/strict query, 404 vs 409, concurrent approval, resubmit audit and field clearing, license correction, non-owner/unverified denial, concurrent resubmit, pending cap and concurrent cap, sixth-request limiter, super-admin promotion script |
| `invitations.test.ts`          |      32 | Create/list/revoke/accept, token never returned, normalization, role restrictions, `OWNER` and unknown fields, any-status membership conflict, duplicate pending, expiry/recreate, 20-pending cap, pharmacy scoping, mail failure, non-admin denial, lazy expiry, revoke audit, cross-pharmacy 404, accept verification/email mismatch/status conflicts/inactive pharmacy, concurrent accept, schema checks, three invitation rate limits    |
| `members.test.ts`              |      31 | List for OWNER/ADMIN and denial for others, cross-pharmacy isolation, role changes and rules, same-role no-op, suspend/reactivate, remove, leave, last-owner protection for every mutation, tenant enforcement after suspension/removal, audit durability after user deletion, re-invite, inviter-lost-access revocation on remove/suspend/leave/demotion                                                                                    |
| **Total**                      | **140** |                                                                                                                                                                                                                                                                                                                                                                                                                                              |

## Mocks and fixtures

- `tests/auth.otp.test.ts` mocks `src/lib/mailer` and extracts the six-digit
  code from the rendered email HTML.
- `tests/auth.google.test.ts` mocks `src/lib/google` so no network call or real
  Google client id is needed. It mocks the mailer too.
- `tests/invitations.test.ts` and `tests/members.test.ts` mock the mailer and
  inspect the invitation recipient and token-bearing link. One invitation test
  forces `sendMail` to reject and asserts `emailSent: false`.
- Each data-writing file creates unique emails. Most files clean up their users,
  pharmacies, audit rows, and dependent rows in `afterAll`. The exception is
  `rate-limit.test.ts`, which only closes the pool, so repeated runs leave more
  unique rate-limit users behind.
- Tests that need deterministic users create their own; they do not rely on
  `pnpm db:seed`.

## Rate-limit tests

The default test environment disables rate limiting. Tests that need it set
`env.RATE_LIMIT_ENABLED = true` and restore it in `finally`. They also use unique
emails and IP-independent keys so one test does not exhaust another test's
budget.

`rate-limit-insurance.test.ts` is special: it sets `REDIS_URL` to a closed port
and `RATE_LIMIT_ENABLED=true` before importing the app, because limiters are
created at route-load time. It verifies that the Redis client is not ready but
the in-memory insurance limiter still blocks the sixth login attempt.

## Concurrency tests

The suite deliberately races operations that the services protect with row
locks or conditional updates:

- Two refreshes with the same token: one success, one reuse detection.
- Concurrent Google sign-ins for the same new subject: one user and one OAuth
  row.
- Concurrent invitation accepts: one `200`, one conflict.
- Concurrent pharmacy approvals: one `200`, one `409`.
- Concurrent resubmits: one success, one `409`.
- Concurrent pharmacy creations at the pending cap: the cap is not exceeded.
- Concurrent resubmits at the pending cap: the cap is not exceeded.

These are integration tests against PostgreSQL, not simulated mocks.

## Database cleanup and isolation

Tests use real inserts and deletes. Cleanup order matters because audit rows use
`ON DELETE SET NULL` and memberships cascade. The files typically delete audit
rows first, then users, then pharmacies, then close the pool. A few tests
explicitly delete users to prove audit durability; those rows are cleaned in
`afterAll`.

The suite does not truncate the whole database. Do not point
`TEST_DATABASE_URL` at a database you care about; the setup only checks the
name suffix, not that it is empty.

## Static checks

```bash
pnpm check
pnpm exec prettier --check .
```

`pnpm check` covers source, tests, and configuration through the root
`tsconfig.json`. Prettier is configured for 4 spaces, 80 columns, LF, double
quotes, semicolons, and ES5 trailing commas.

## Troubleshooting

| Symptom                                               | Likely cause                                                                |
| ----------------------------------------------------- | --------------------------------------------------------------------------- |
| `TEST_DATABASE_URL is required`                       | The variable was not exported for the test command                          |
| `must point to a database whose name ends with _test` | Safety check rejected the URL                                               |
| Missing table/column                                  | Migrations were not applied to the test database                            |
| `ECONNREFUSED`                                        | PostgreSQL or Redis is not running                                          |
| Rate-limit tests interfere                            | A test left `env.RATE_LIMIT_ENABLED` true or reused an email                |
| Timeout                                               | A lock is held by a failed test or the database is slow; files run serially |
| Pool does not exit                                    | A test failed before `afterAll`; check the first failure                    |

## Related documents

- [Development](development.md)
- [Database](database/README.md)
- [Authentication](authentication.md)
- [Known limitations](known-limitations.md)
