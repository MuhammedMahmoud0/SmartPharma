# Architecture

## Shape

SmartPharma is a modular monolith. One Express process serves the API, talks to
PostgreSQL through Drizzle, optionally uses Redis for distributed rate limits,
and sends email through SMTP or a development console driver. There is no
separate worker process, message queue, or UI in this repository.

```text
Client
  │
  ▼
Express 5 app (src/app.ts)
  ├── PostgreSQL 17 (Drizzle ORM)
  ├── Redis 7 (optional; rate limiting)
  ├── SMTP or console (email)
  └── Google Identity (ID-token verification)
```

## Layers

Each feature module keeps the same internal layers:

```text
routes → controller → service → repository → Drizzle schema
                 │
                 └── lib/ helpers, errors, audit, config
```

- **Routes** declare the middleware chain and call one controller.
- **Controllers** read validated input from `res.locals.validated`, call a
  service, and shape the HTTP response. They do not contain business rules or
  `try/catch` blocks; Express 5 forwards rejected promises to the error
  middleware.
- **Services** own business rules, transactions, authorization decisions inside
  a transaction, and audit writes.
- **Repositories** contain Drizzle queries and row-locking helpers. They do not
  decide HTTP status codes.
- **Schema** files define tables, enums, constraints, indexes, and relations.

Shared code lives in:

| Path               | Responsibility                                                     |
| ------------------ | ------------------------------------------------------------------ |
| `src/config/`      | Environment validation, logging, mail, Google OAuth, Redis         |
| `src/errors/`      | `CustomError` subclasses and status/code conventions               |
| `src/lib/`         | JWT, passwords, OTP, refresh/invitation tokens, audit, rate limits |
| `src/middlewares/` | Authentication, tenant resolution, validation, origin, errors      |
| `src/routes/`      | `/api` and `/api/v1` composition                                   |
| `src/types/`       | `req.user`, `req.tenant`, and token types                          |

## Request lifecycle

The global middleware order in `src/app.ts` is:

```text
helmet
→ compression
→ express.json({ limit: "100kb" })
→ pino-http request logger
→ CORS
→ cookie-parser
→ /api router
→ not-found handler
→ error handler
```

`x-powered-by` is disabled. `trust proxy` is set only when `TRUST_PROXY > 0`.
CORS allows requests with no `Origin` header and origins listed in
`CORS_ORIGINS`; it sends credentials and allows `Content-Type`,
`Authorization`, and `X-Pharmacy-Id`. `Retry-After` is exposed to browsers.

Route-level chains follow these patterns:

```text
public auth:        rate limit(s) → validate → controller
authenticated:      authenticate → validate → controller
tenant read:        authenticate → tenant → controller
tenant management:  authenticate → tenant → requirePharmacyRole → validate
                    → [rate limit] → controller
pharmacy creation:  authenticate → requireVerifiedEmail → validate
                    → per-user rate limit → controller
```

`requireTrustedOrigin` is applied to the routes that set or consume the refresh
cookie, and to password reset/change: Google sign-in/link/unlink, refresh,
logout, logout-all, password reset, and password change. It returns
`403 UNTRUSTED_ORIGIN` when an `Origin` header is present and not allowlisted.
Requests with no `Origin` header are allowed.

## Modules

| Module        | Responsibility                                                                      |
| ------------- | ----------------------------------------------------------------------------------- |
| `auth`        | Registration, login, access/refresh tokens, sessions, OTP, password changes, Google |
| `pharmacies`  | Pharmacy creation, `/mine`, `/current`, updates, rejected resubmission              |
| `invitations` | Staff invitation create/list/revoke/accept                                          |
| `members`     | Member list, role changes, suspend/reactivate/remove/leave                          |
| `admin`       | `SUPER_ADMIN` pharmacy review                                                       |

The route composition is in `src/routes/v1/index.ts`:

```text
/api/v1/auth          → authRouter
/api/v1/admin         → adminRouter
/api/v1/pharmacies    → pharmaciesRouter
/api/v1/invitations   → invitationAcceptRouter
```

## Transactions and concurrency

Critical mutations use `db.transaction` and explicit row locks:

- **Refresh rotation** locks the refresh-token row with `SELECT ... FOR UPDATE`,
  revokes the old row, inserts the replacement, and links the two rows.
- **Pharmacy creation** locks the user row before counting pending pharmacies,
  so concurrent creations cannot exceed the cap of three.
- **Resubmission** locks the user row and updates only a `REJECTED` pharmacy.
- **Admin review** performs one atomic `UPDATE ... WHERE status = 'PENDING'`;
  the loser gets `409 PHARMACY_ALREADY_REVIEWED`.
- **Invitation acceptance** locks the invitation row, creates the membership,
  and marks the invitation accepted in one transaction.
- **Member mutations** lock the pharmacy row first, then re-read the actor's
  membership, then lock the target membership. This prevents a stale role from
  bypassing a concurrent demotion or suspension.

Unique violations are translated through `src/lib/db-errors.ts`, including
errors wrapped by Drizzle transactions. This is how duplicate emails, license
numbers, slugs, OAuth identities, and pending invitations become `409` responses
instead of `500`.

## Error contract

Errors thrown from services use `CustomError` subclasses. The central handler
returns:

```json
{
    "status": "fail",
    "message": "Human-readable message",
    "code": "MACHINE_READABLE_CODE",
    "details": [{ "field": "body.email", "message": "Invalid email" }],
    "requestId": "req-1"
}
```

- `status` is `"fail"` for 4xx and `"error"` for 5xx.
- `details` appears for validation errors.
- `requestId` comes from pino-http's request id, or an inbound `x-request-id`
  header if present.
- `stack` appears only outside production.
- Unknown errors become `500 INTERNAL_ERROR`; production hides the original
  message. Invalid JSON becomes `400 INVALID_JSON`; an oversized body becomes
  `413 PAYLOAD_TOO_LARGE`.
- Unknown routes become `404 NOT_FOUND`.

## Observability

- `pino` writes structured logs. Development uses `pino-pretty`; tests are
  silent.
- `pino-http` logs method, URL, and status, plus user id and tenant id when they
  are set. `/api/health` is excluded from access logging.
- Redaction covers authorization and cookie headers, set-cookie, passwords,
  access/refresh tokens, OTP codes, and nested token fields.
- Security-relevant events are written to `audit_logs`; failed logins are
  logger-only. See [security.md](security.md) for the event list.

## Configuration and runtime services

`src/config/env.ts` parses the environment once at module load and exits on
failure. Production validation rejects the console mail driver, requires Redis
when rate limiting is enabled, and requires a non-empty CORS allowlist.

Redis is optional in development. When `REDIS_URL` is absent, rate limiting uses
a per-process in-memory store. When Redis is configured, each limiter uses a
Redis store with an in-memory insurance limiter so a Redis outage degrades to
per-process limiting instead of failing requests. `closeRedis()` exists for
process shutdown and tests, but `src/server.ts` does not install signal
handlers.

Email is sent after the database transaction that created the OTP or invitation
commits. SMTP failures are logged; they do not roll back the business change.

## Boundaries

- The backend owns API contracts, authorization, schema design, and state.
- The UI is not in this repository. Frontend code must treat the documented
  response shapes and cookie rules as the contract.
- Tenant isolation is application-level. There is no Row Level Security or
  database role separation. This is recorded in
  [known-limitations.md](known-limitations.md).

## Related documents

- [Authentication](authentication.md)
- [Authorization](authorization.md)
- [Multi-tenancy](multi-tenancy.md)
- [Security](security.md)
- [Database](database/README.md)
- [Known limitations](known-limitations.md)
