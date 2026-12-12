# SmartPharma — Authentication & Authorization Plan

Status: **approved — Phases 1–7 implemented and committed; Phase 7A: c344fcb, Phase 7B: 69e8da7**
Scope: Phases 1–7 (Phase 7 split into 7A invitations and 7B member management)
Last updated: 2026-12-12

Approved on 2026-12-03. Phase 7 decisions were approved on 2026-12-12 and are
recorded in section 9. Phases 1–6 are implemented, tested, and committed.
Phase 7A and 7B are implemented and committed as `c344fcb` and `69e8da7`.
Migration `0002` is generated and applied to both `smartpharma` and
`smartpharma_test`. Phase 7B needs no schema change.

---

## 1. What was learned from `AniAsk/backend`

**Structure & flow**

- Layered by technical role: `routes/ → controllers/ → services/ → db`, with
  `validators/`, `middlewares/`, `types/`, `utils/`. SmartPharma uses
  `modules/<name>/` instead, so keep the layer separation _inside_ each module
  (`routes → controller → service → repository`).
- Controllers are thin, no `try/catch` (Express 5 forwards rejected promises),
  services throw `CustomError`, routers are `export default`.
- Register/login follow: validate → controller → service → transaction → strip
  password → return.

**JWT / auth**

- `jsonwebtoken`, payload `{ userId }` only, secrets + TTLs from Zod-validated
  `env`, access 15m / refresh 7d.
- `authMiddleware` reads `Authorization: Bearer`, assigns `req.user`, errors via
  `next(new CustomError(...))`.
- Global typing via
  `declare global { namespace Express { interface Request { user?: ... } } }`.
- Refresh token was sent as `httpOnly`, `sameSite: "lax"`, `secure`-in-prod
  cookie.

**Validation / errors**

- Zod **v4**, every schema wraps `{ body, query, params }` and `.default({})`
  the unused parts; DTOs are `z.infer<typeof schema>["body"]`.
- `validate(schema)` writes to `res.locals.validated`; controllers read it
  (sometimes they bypassed it — do not repeat that).
- One `CustomError(message, statusCode)`, central handler, `{ status, message }`
  in prod.

**OTP / email**

- 6 digits from `crypto.randomInt`, bcrypt-hashed, one row per user,
  `expiresAt`, `attempts` max 5, 60s resend cooldown, deleted on success.
- Nodemailer + env SMTP + inline HTML, sent **after** the DB transaction
  commits.

**What will deliberately change (old code has real bugs)**

- Refresh tokens were stored **raw**, never rotated, never JWT-verified, and
  `expiresAt` was never checked. Fix all of that.
- OTP attempt increment used the outer `db` inside a transaction (not rolled
  back). Use `tx` everywhere.
- No rate limiting, no helmet, CORS hard-coded, no audit logs, no OAuth, no
  tests. Addressed in this plan.
- `req.user!` non-null assertions → replaced with typed helper accessors.
- Swagger JSDoc in routes → replaced by `.http` collections + README.

**Conventions to keep**

4-space, double quotes, semicolons, ~80 cols; kebab-case with dotted role
suffix; snake_case SQL columns written explicitly; `uuid().defaultRandom()` PKs;
`timestamptz` `defaultNow()` + `$onUpdate`; cascade FKs; Zod `safeParse` +
`process.exit(1)`; router default exports.

---

## 2. Assumptions

1. The DB currently has the initial migration applied and little/no real data
   (safe to alter).
2. No production clients exist yet, so `/api/v1` can be mounted and
   `users.password_hash` can become nullable.
3. "Log in" for the pharmacy platform means: any `USER` can log in; pharmacy
   access is decided by membership.
4. Pharmacy `ACTIVE` is the single gate for tenant-scoped endpoints; membership
   `ACTIVE` is a second gate.
5. Email delivery is SMTP via nodemailer; dev can use a console driver so OTPs
   are testable in `.http` files.

Correct any of the above before approval.

---

## 3. Proposed folder structure

```text
src/
├── app.ts                          # helmet, cors, compression, json limit, /api mount
├── server.ts                       # trust proxy note, graceful shutdown
├── config/
│   ├── env.ts                      # + all auth env vars
│   ├── mail.ts                     # nodemailer transport (smtp | console)
│   ├── oauth.ts                    # Google OAuth2Client
│   ├── redis.ts                    # Phase 4
│   ├── logger.ts / http-logger.ts  # + redaction
├── db/
│   ├── schema/
│   │   ├── users.ts                # password_hash nullable
│   │   ├── refresh-tokens.ts       # unique hash + device metadata
│   │   ├── otp-codes.ts            # new
│   │   ├── oauth-accounts.ts       # new
│   │   ├── audit-logs.ts           # new
│   │   ├── enums.ts                # + otp_purpose, oauth_provider
│   │   └── index.ts
│   ├── relations/                  # + new relations
│   ├── seed.ts                     # implement (dev fixtures)
│   └── migrations/                 # generated only
├── errors/
│   └── custom.error.ts             # + headers, validation details
├── middlewares/
│   ├── auth.middleware.ts          # authenticate, requireGlobalRole
│   ├── tenant.middleware.ts        # tenant, requirePharmacyRole  (replaces tenent.*)
│   ├── validation.middleware.ts    # validate(schema)
│   ├── rate-limit.middleware.ts    # + limiter helpers
│   ├── error.middleware.ts         # requestId, Retry-After, details
│   └── index.ts
├── lib/
│   ├── jwt.ts                      # sign/verify access tokens
│   ├── password.ts                 # bcrypt wrapper
│   ├── refresh-token.ts            # generate + SHA-256 hash
│   ├── otp.ts                      # generate + HMAC + timingSafeEqual
│   ├── mailer.ts / email-templates.ts
│   ├── google.ts                   # verifyIdToken
│   ├── invitation-token.ts         # generate + SHA-256 hash (Phase 7A)
│   ├── audit.ts                    # auditLog(tx?, event)
│   └── rate-limit/                 # keys.ts, store.ts, limiters.ts
├── modules/
│   ├── auth/                       # routes, controller, service,
│   │   ├── token.service.ts        #   token.service, otp.service,
│   │   ├── otp.service.ts          #   google.service,
│   │   ├── google.service.ts       #   user.repository, token.repository,
│   │   ├── auth.repository.ts      #   otp.repository,
│   │   ├── token.repository.ts     #   validation, types, index
│   │   ├── otp.repository.ts
│   │   ├── auth.validation.ts
│   │   ├── auth.types.ts
│   │   └── index.ts
│   ├── pharmacies/                 # same slice
│   ├── invitations/                # Phase 7A: create/list/revoke/accept
│   ├── members/                    # Phase 7B: list/role/suspend/reactivate/remove/leave
│   └── admin/                      # same slice (SUPER_ADMIN endpoints)
├── routes/
│   ├── index.ts                    # /health + mount /v1
│   └── v1/index.ts                 # auth, pharmacies, admin
├── scripts/
│   ├── mint-dev-token.ts           # Phase 1 testing only, blocks in prod
│   └── promote-super-admin.ts      # Phase 6 production bootstrap
└── types/
    ├── http.d.ts                   # user, tenant, Locals.validated
    └── auth.types.ts               # AccessTokenPayload, AuthenticatedUser, TenantContext

rest-client/                        # Kulala collections
├── auth.http
├── pharmacies.http
├── invitations.http
├── members.http
├── admin.http
└── rate-limit.http
http-client.env.json                # shared vars (already points at /api/v1)
```

Notes:

- Delete the empty typo file `src/middlewares/tenent.middleware.ts` after
  creating `tenant.middleware.ts`.
- Keep `config/index.ts` / `config/swagger.ts` untouched for now (unused);
  optional cleanup later.

---

## 4. Database / schema changes (needs explicit approval)

The generated migration history is:

- `0000_clear_jetstream.sql` — initial enums, users, pharmacies, memberships,
  refresh tokens.
- `0001_open_hitman.sql` — auth/OAuth/OTP/audit tables, nullable password,
  review columns, token metadata.
- `0002_pharmacy_invitations.sql` — invitation enum, table, checks, indexes,
  foreign keys.

Phase 7B needs no additional schema change.

### 4.1 `users` — allow Google-only accounts

```ts
// users.ts — single change
passwordHash: text("password_hash"), // nullable: null => OAuth-only account
```

Rationale: nullable is simpler and honest vs. storing a random unusable bcrypt
hash. Login rejects `null` as invalid credentials; "set a password" is done
through the existing forgot-password OTP flow. Add a check in code:
`passwordHash === null` → no local password.

Email stays case-sensitive unique at DB level; **the app normalizes to
lowercase on every write/lookup** (register, login, OTP, Google). If a
DB-level guarantee is wanted, a functional unique index would be needed —
recommendation is app normalization only, no schema risk.

### 4.2 New `otp_codes` (email verification, password reset, future email change)

```ts
export const otpPurposeEnum = pgEnum("otp_purpose", [
    "EMAIL_VERIFICATION",
    "PASSWORD_RESET",
    "EMAIL_CHANGE", // reserved, not implemented yet
]);

export const otpCodes = pgTable(
    "otp_codes",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        userId: uuid("user_id")
            .notNull()
            .references(() => users.id, { onDelete: "cascade" }),
        purpose: otpPurposeEnum("purpose").notNull(),
        codeHash: text("code_hash").notNull(),
        expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
        attempts: integer("attempts").notNull().default(0),
        consumedAt: timestamp("consumed_at", { withTimezone: true }),
        createdAt: timestamp("created_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (t) => [
        index("otp_codes_user_purpose_idx").on(t.userId, t.purpose),
        uniqueIndex("otp_codes_active_uq")
            .on(t.userId, t.purpose)
            .where(sql`${t.consumedAt} is null`),
    ]
);
```

### 4.3 New `oauth_accounts`

```ts
export const oauthProviderEnum = pgEnum("oauth_provider", ["GOOGLE"]);

export const oauthAccounts = pgTable(
    "oauth_accounts",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        userId: uuid("user_id")
            .notNull()
            .references(() => users.id, { onDelete: "cascade" }),
        provider: oauthProviderEnum("provider").notNull(),
        providerAccountId: varchar("provider_account_id", {
            length: 255,
        }).notNull(), // Google "sub"
        createdAt: timestamp("created_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp("updated_at", { withTimezone: true })
            .notNull()
            .defaultNow()
            .$onUpdate(() => new Date()),
    },
    (t) => [
        unique("oauth_accounts_provider_account_uq").on(
            t.provider,
            t.providerAccountId
        ),
        unique("oauth_accounts_user_provider_uq").on(t.userId, t.provider),
    ]
);
```

Do **not** store Google access/refresh tokens (not needed for ID-token
sign-in).

### 4.4 `refresh_tokens` — add device metadata

```ts
tokenHash: text("token_hash").notNull(),
userAgent: text("user_agent"),
ipAddress: varchar("ip_address", { length: 45 }),
lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
// existing expiresAt / revokedAt / replacedByTokenId stay

// replace the non-unique index with a unique one
uniqueIndex("refresh_tokens_token_hash_uq").on(table.tokenHash),
index("refresh_tokens_user_id_idx").on(table.userId),
```

### 4.5 New `audit_logs`

```ts
export const auditLogs = pgTable(
    "audit_logs",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        actorUserId: uuid("actor_user_id").references(() => users.id, {
            onDelete: "set null",
        }),
        pharmacyId: uuid("pharmacy_id").references(() => pharmacies.id, {
            onDelete: "set null",
        }),
        action: varchar("action", { length: 100 }).notNull(), // e.g. "auth.login.failed"
        entityType: varchar("entity_type", { length: 50 }),
        entityId: uuid("entity_id"),
        metadata: jsonb("metadata").$type<Record<string, unknown>>(),
        ipAddress: varchar("ip_address", { length: 45 }),
        userAgent: text("user_agent"),
        createdAt: timestamp("created_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (t) => [
        index("audit_logs_actor_idx").on(t.actorUserId, t.createdAt),
        index("audit_logs_pharmacy_idx").on(t.pharmacyId, t.createdAt),
        index("audit_logs_action_idx").on(t.action),
    ]
);
```

Never store tokens, OTPs, passwords, or request bodies containing them.

### 4.6 `pharmacies` — review outcome (Phase 6)

```ts
reviewNote: text("review_note"),
reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id, {
    onDelete: "set null",
}),
```

Needed so a rejected owner can see _why_, without exposing audit logs.

### 4.7 Phase 7A — `pharmacy_invitations` (approved 2026-12-12)

New `invitation_status` enum (`PENDING`, `ACCEPTED`, `REVOKED`, `EXPIRED`) and
`pharmacy_invitations`:

| Column         | Type             | Notes                                      |
| -------------- | ---------------- | ------------------------------------------ |
| `id`           | uuid PK          | `defaultRandom()`                          |
| `pharmacy_id`  | uuid FK          | → `pharmacies.id`, `ON DELETE CASCADE`     |
| `email`        | varchar(255)     | lowercase; `CHECK (email = lower(email))`  |
| `role`         | `pharmacy_role`  | never `OWNER`; `CHECK (role <> 'OWNER')`   |
| `token_hash`   | text             | SHA-256 of the opaque `inv_…` token; unique |
| `status`       | `invitation_status` | default `PENDING`                      |
| `invited_by_user_id` | uuid FK    | → `users.id`, `ON DELETE SET NULL`         |
| `expires_at`   | timestamptz      | `now + INVITATION_TTL_DAYS`                |
| `accepted_at`  | timestamptz      | nullable                                   |
| `accepted_by_user_id` | uuid FK   | → `users.id`, `ON DELETE SET NULL`         |
| `revoked_at`   | timestamptz      | nullable                                   |
| `revoked_by_user_id` | uuid FK    | → `users.id`, `ON DELETE SET NULL`         |
| `created_at` / `updated_at` | timestamptz | `defaultNow()` / `$onUpdate`  |

Indexes:

- unique `token_hash`;
- unique `(pharmacy_id, email)` **where `status = 'PENDING'`** (one live
  invitation per email per pharmacy);
- `(pharmacy_id, status, created_at)` for the list endpoint;
- `email`, `invited_by_user_id`.

`pharmacy_memberships` needs no Phase 7 schema change.

**Future-schema note:** removal from a pharmacy is a hard delete (Phase 7B), so
future domain tables must reference `users.id` (with `ON DELETE SET NULL` where
the row must survive), never a pharmacy-membership id. Membership ids are not
stable identities.

---

## 5. Cross-cutting design decisions

### 5.1 Token model

- **Access token**: JWT HS256, payload `{ sub: userId, type: "access" }`,
  `iss`/`aud` set, TTL 15m. Role/status are **not** in the token —
  `authenticate` loads the user each request, so suspension/role changes are
  immediate.
- **Refresh token**: **opaque** random 48 bytes (`rt_<base64url>`), stored as
  **SHA-256 hash**. Recommendation over a JWT refresh token: it must be
  DB-validated anyway, and an opaque token removes algorithm-confusion and
  payload-tampering surface. (If a JWT refresh token is wanted, it changes
  `lib/refresh-token.ts` only.)
- **Rotation** (single DB transaction, `SELECT … FOR UPDATE` on the token row):
    1. no row → 401
    2. row `revoked_at IS NOT NULL` → **reuse detected** → revoke all active
       tokens for that user + audit + 401
    3. expired → 401
    4. else insert new token, set old `revoked_at` + `replaced_by_token_id`,
       return new pair.
- Note: a legitimate double-refresh (frontend retry) looks like reuse and logs
  the user out everywhere. Two mitigations: frontend single-flight refresh, and
  optionally a 10s grace window. Recommendation is to ship the strict rule as
  requested and add the grace window later if it bites.
- **Delivery**: access token in JSON (frontend keeps it in memory, never
  `localStorage`); refresh token in an `httpOnly`, `secure` (prod),
  `sameSite=lax`, `path=/api/v1/auth`, `maxAge=7d` cookie named `sp_refresh`.
  Non-browser clients may send it in the JSON body instead (decide D3).
- Login sets both; refresh rotates both; logout revokes + clears cookie;
  logout-all revokes every active token for the user.

### 5.2 Tenant header

- Header: **`X-Pharmacy-Id`**, value = **UUID** (recommended). Slug can be
  renamed and is user-visible; UUID is stable. `/auth/me` returns each
  membership's `pharmacyId` + `slug` so the frontend can build its switcher.
- `tenant` middleware: validate UUID → lookup `(userId, pharmacyId)` → 403 if
  no row (never 404, to avoid enumeration) → check
  `membership.status === ACTIVE` and `pharmacy.status === ACTIVE` → attach
  `req.tenant = { pharmacy, membership }`.
- `requirePharmacyRole(...roles)`: explicit role list; **OWNER always passes**.
  ADMIN does _not_ implicitly pass a PHARMACIST check (roles are duties, not
  ranks) — confirm D9.
- **No implicit SUPER_ADMIN tenant bypass.** Platform admins use `/admin/*`.
  Any future impersonation must be explicit and audited.
- Tenant isolation is enforced twice: middleware + every tenant repository
  query takes `pharmacyId` from `req.tenant` and filters
  `and(eq(row.pharmacyId, pharmacyId), eq(row.id, id))`. Client-supplied
  `pharmacyId` in bodies is ignored. Cross-tenant IDs return **404**, not 403.

### 5.3 Middleware order

```text
Global: helmet → cors → compression → express.json({limit:"100kb"})
        → cookieParser → httpLogger → routes → notFound → error

login/register/otp:   rateLimit → validate → controller
protected:            authenticate → [requireGlobalRole] → rateLimit?
                      → validate → tenant → requirePharmacyRole → controller
invitation create:    authenticate → tenant → requirePharmacyRole("ADMIN")
                      → validate → user rateLimit → pharmacy rateLimit
                      → controller
invitation accept:    authenticate → requireVerifiedEmail → validate
                      → user rateLimit → controller
```

Validation runs before the invitation limiters, so invalid bodies do not consume
the budget. The pharmacy-scoped limiter needs `req.tenant`, hence tenant lookup
must precede it.

`authenticate` rejects missing/invalid/expired tokens, then loads the user and
rejects `!isActive`.

### 5.4 Validation & typing (Zod v4, matching AniAsk)

- `validate(schema)` parses `{ body, query, params }` into
  `res.locals.validated`; schemas `.default({})` unused parts; DTOs inferred in
  `.validation.ts`.
- To remove AniAsk's casts, controllers type
  `Response<unknown, { validated: z.infer<typeof schema> }>` (Express 5
  `Locals` generic). If the types fight, fallback is
  `res.locals.validated.body as LoginInput` in one place.
- `Request` augmentation: `user?: AuthenticatedUser`, `tenant?: TenantContext`;
  helper `getAuthUser(req)` / `getTenant(req)` throw if middleware was skipped.

### 5.5 Error contract

```json
{
    "status": "fail",
    "code": "TENANT_ACCESS_DENIED",
    "message": "You do not have access to this pharmacy",
    "details": [{ "field": "body.email", "message": "Invalid email" }],
    "requestId": "..."
}
```

`CustomError` gains `headers?: Record<string, string>` (for `Retry-After`) and
`details` is returned for validation errors. Stack stays dev-only. Codes
include `UNAUTHORIZED`, `TOKEN_EXPIRED`, `FORBIDDEN`, `TENANT_REQUIRED`,
`TENANT_ACCESS_DENIED`, `PHARMACY_NOT_ACTIVE`, `MEMBERSHIP_NOT_ACTIVE`,
`EMAIL_NOT_VERIFIED`, `INVALID_CREDENTIALS`, `EMAIL_ALREADY_EXISTS`,
`OTP_INVALID/EXPIRED/COOLDOWN/ATTEMPTS_EXCEEDED`, `RATE_LIMITED`, `GOOGLE_*`,
`VALIDATION_ERROR`.

### 5.6 OTP rules

6 digits, `crypto.randomInt`, **HMAC-SHA256 with `OTP_HMAC_SECRET`**
(recommended over bcrypt: 10⁶ space means bcrypt buys little, and HMAC keeps
the verify endpoint fast), constant-time compare, 10 min TTL, 5 attempts, 60s
resend cooldown, one active code per `(user, purpose)`, consumed on success,
previous code deleted on new issue, email sent **after** commit.

---

## 6. Phase plan

### Phase 1 — Foundation, schema, middlewares — **done**

**Files**

- Create: `middlewares/auth.middleware.ts`, `middlewares/tenant.middleware.ts`,
  fill `validation.middleware.ts`, update `middlewares/index.ts`
- Modify: `errors/custom.error.ts`, `types/http.d.ts`, `config/env.ts` (JWT
  vars), `app.ts`, `routes/index.ts`, `routes/v1/index.ts`,
  `db/schema/{enums,users,refresh-tokens,index}.ts`, relations, `package.json`
  (`db:seed`), `db/seed.ts`
- Create: new schema files, `lib/{jwt,password,audit}.ts`,
  `modules/pharmacies/*` (minimal), `scripts/mint-dev-token.ts`,
  `rest-client/{pharmacies,admin}.http`
- Delete: empty `middlewares/tenent.middleware.ts`

**Endpoints**

| Method | Path                         | Chain                                           |
| ------ | ---------------------------- | ----------------------------------------------- |
| GET    | `/api/v1/pharmacies/current` | authenticate → tenant                           |
| GET    | `/api/v1/admin/ping`         | authenticate → requireGlobalRole("SUPER_ADMIN") |

**Test without Phase 2:** seed fixtures +
`pnpm exec tsx src/scripts/mint-dev-token.ts owner.a@example.com` (refuses in
production), then run `admin.http` / `pharmacies.http`:

- missing/garbage/expired token → 401
- USER on `/admin/ping` → 403; SUPER_ADMIN → 200
- no `X-Pharmacy-Id` / bad UUID → 400
- ACTIVE pharmacy A → 200; pharmacy B (not a member) → 403; PENDING pharmacy
  → 403; SUSPENDED membership → 403
- `pnpm check` clean; inspect generated SQL before `db:migrate`.

---

### Phase 2 — Core auth (split into 2A / 2B) — **done**

**2A — identity**

| Method | Path                    | Notes                                                     |
| ------ | ----------------------- | --------------------------------------------------------- |
| POST   | `/api/v1/auth/register` | 201, user only; no tokens until verified                  |
| POST   | `/api/v1/auth/login`    | 200 + access token + refresh cookie                       |
| GET    | `/api/v1/auth/me`       | user + memberships (pharmacy id, name, slug, role/status) |

Files: fill
`modules/auth/{auth.routes,auth.controller,auth.service,auth.repository,auth.validation,auth.types,index}.ts`,
`token.service.ts`, `token.repository.ts`, `lib/refresh-token.ts`; env
TTL/cookie vars.

Rules: lowercase email; bcrypt cost 12, min 10 / max 72 chars; unique-violation
→ 409; dummy bcrypt compare when user not found (timing) + generic
`INVALID_CREDENTIALS`; `isActive` check; email-verification flag (see D10) so
Phase 2 users can still log in until Phase 3.

**2B — sessions**

| Method | Path                        | Notes                         |
| ------ | --------------------------- | ----------------------------- |
| POST   | `/api/v1/auth/refresh`      | rotation + reuse detection    |
| POST   | `/api/v1/auth/logout`       | idempotent, cookie-based, 204 |
| POST   | `/api/v1/auth/logout-all`   | authenticate, revoke all      |
| GET    | `/api/v1/auth/sessions`     | device list                   |
| DELETE | `/api/v1/auth/sessions/:id` | own session only              |

**Testing (`auth.http`)**: register → login (post-request script stores
`ACCESS_TOKEN`) → me. Capture refresh token from `Set-Cookie`; refresh twice;
replay the old token → 401 and the new token must also fail (all revoked).
Logout → refresh fails.

---

### Phase 3 — Email OTP — **done**

**Files:** `config/mail.ts`, `lib/{mailer,email-templates,otp}.ts`,
`modules/auth/{otp.service,otp.repository}.ts`, route/controller/validation
additions, env mail + OTP vars.

**Endpoints**

| Method | Path                           | Notes                                               |
| ------ | ------------------------------ | --------------------------------------------------- |
| POST   | `/api/v1/auth/email/verify`    | `{ email, code }`                                   |
| POST   | `/api/v1/auth/email/resend`    | 202, generic, 60s cooldown                          |
| POST   | `/api/v1/auth/password/forgot` | 202 always, no enumeration                          |
| POST   | `/api/v1/auth/password/reset`  | `{ email, code, password }`, revokes all sessions   |
| POST   | `/api/v1/auth/password/change` | authenticated, current + new, revoke other sessions |

Register now creates + sends `EMAIL_VERIFICATION`; login enforces verification
when the flag is on. `MAIL_DRIVER=console` in dev so the `.http` flow is
testable without SMTP. Send failures are logged, never fail the transaction;
resend endpoint covers it.

**Testing**: register → read OTP from server log → verify → login. Request
reset → reset → old password fails, all refresh tokens dead. Wrong code ×6 →
attempts-exceeded; expired code → `OTP_EXPIRED`; resend within 60s → 429.

---

### Phase 4 — Rate limiting & hardening — **done**

- `ioredis` + `rate-limiter-flexible` (recommended; Redis fits, is atomic, has
  native TTL + `blockDuration`, and will be reused later). Abstraction in
  `lib/rate-limit/` so tests can use the memory store.
- Limits: `login` 5/min keyed `ip+email` → 1h block, plus `ip`-only 20/min →
  1h block to stop spraying; `register` 5/min per IP; `otp resend`/`forgot`
  5/min keyed `ip+email`; `otp verify` 10/min per IP (per-code 5-attempt cap
  already in DB); `reset` 5/min per IP; `refresh` 30/min per IP. All 429s carry
  `Retry-After` and `RATE_LIMITED`.
- Redis store with a per-process `RateLimiterMemory` insurance limiter. The
  client fails fast (`enableOfflineQueue: false`,
  `maxRetriesPerRequest: 1`) but keeps reconnecting; one warning is logged per
  outage, and a recovery message is logged when Redis is ready again.
- Block duration env-configurable (`RATE_LIMIT_BLOCK_SECONDS`).
- `helmet`, `compression`, `app.disable("x-powered-by")`, `trust proxy` from
  env (critical for correct `req.ip`), JSON 100kb limit, CORS allowlist from
  `CORS_ORIGINS` with `credentials: true`, `X-Pharmacy-Id` allowed and
  `Retry-After` exposed. `Origin` checks cover refresh, logout, logout-all,
  password reset/change, and session revoke; link/unlink Google also use it.
- Pino redaction for `authorization`, `cookie`, `set-cookie`, password/code
  fields. Audit events cover refresh reuse detection, password reset/change,
  email verification, and Google link/signup/unlink. Login success/failure is
  never written to `audit_logs`; failures are logger-only.
- **Testing**: Vitest + Supertest cover the 429/Retry-After path, CORS,
  cookie-endpoint origin checks, and Redis outage insurance fallback.
  `rate-limit.http` keeps the manual 6-login, preflight, origin, and tenant
  checks.

---

### Phase 5 — Google sign-in

Status: **implemented (2026-12-10), awaiting review**.

- Flow: **frontend Google Identity Services gets an ID token →
  `POST /auth/google` → backend verifies it** with `google-auth-library`
  (`audience = GOOGLE_CLIENT_ID`, checks `iss`, `exp`, `email_verified`). No
  Google access/refresh tokens are stored. Authorization Code + PKCE is not
  needed for sign-in.
- `GOOGLE_CLIENT_ID` is optional so the API still boots without Google. When it
  is missing, the Google endpoints return 503 `GOOGLE_NOT_CONFIGURED`.
  `GOOGLE_CLIENT_SECRET` is not needed for the ID-token flow.
- Sign-in rules (stricter than the minimum, deliberately):
    1. Invalid/expired/wrong-audience token → 401 `GOOGLE_TOKEN_INVALID`.
       `email_verified !== true` → 401 `GOOGLE_EMAIL_NOT_VERIFIED`.
    2. Existing `oauth_accounts(provider, sub)` → log that user in; inactive user
       → 401 `ACCOUNT_UNAVAILABLE`.
    3. Email matches a local user **and that local user is already verified** →
       link + log in.
    4. Email matches an **unverified** local user → **do not auto-link**
       (pre-hijacking defense); return 409 `GOOGLE_ACCOUNT_CONFLICT`.
    5. No match → create user (`password_hash = NULL`,
       `is_email_verified = true`) + oauth row in one transaction.
    6. `oauth_accounts` already has both required unique constraints —
       `unique(provider, provider_account_id)` and
       `unique(user_id, provider)` — so Phase 5 needs **no migration**. If either
       is ever missing, add it with a migration before relying on the recovery
       logic.
    7. Concurrent requests that lose a unique race are **re-read and continued**,
       not returned as 500. Concurrent sign-ins for the same new Google subject
       therefore converge on one user and one oauth row.
    8. Every path that issues a session re-checks `is_active`, including existing
       oauth logins, auto-links, explicit links, and new-user creation.
    9. Missing `given_name`/`family_name` fall back to `name`, the email local
       part, or `Google`/`User`, then truncate to the column limit, so the
       non-null name columns cannot break. The service normalizes again before
       writing.
- Endpoints:

| Method | Path                       | Chain / result                                                  |
| ------ | -------------------------- | --------------------------------------------------------------- |
| POST   | `/api/v1/auth/google`      | origin → `googleRateLimit` → validate → verify → 200 session    |
| POST   | `/api/v1/auth/google/link` | origin → authenticate → `googleRateLimit` → validate → 200 user |
| DELETE | `/api/v1/auth/google`      | origin → authenticate → `googleRateLimit` → 204                 |

- `POST /google` returns the same session shape as login, sets the refresh
  cookie, and includes `refreshToken` in the body outside production. It uses
  `requireTrustedOrigin` because it sets the refresh cookie.
- `POST /google/link` requires a verified Google email (`emailVerified !== true`
  → 401 `GOOGLE_EMAIL_NOT_VERIFIED`) and requires the Google email to match the
  authenticated user's email; mismatch → 409 `GOOGLE_EMAIL_MISMATCH`. Relinking
  the same `sub` is idempotent; a different linked Google identity → 409
  `GOOGLE_ALREADY_LINKED`; a `sub` owned by another user → 409
  `GOOGLE_ACCOUNT_CONFLICT`. A successful link also marks the local email
  verified, because Google proved ownership.
- `DELETE /google` is 204 after unlinking, 404 `GOOGLE_NOT_LINKED` when nothing
  is linked, and 409 `GOOGLE_ONLY_CREDENTIAL` when `password_hash` is null.
- Google endpoints are rate-limited to 10/min per IP. Audit actions are
  `auth.google.signup`, `auth.google.linked`, and `auth.google.unlinked`;
  normal Google login is not audited, matching the login policy.
- Password reset already supports `password_hash = NULL`: an active Google-only
  user can request a reset OTP and set a password. Password login before that
  returns `INVALID_CREDENTIALS`.
- **Testing**: integration tests mock `verifyGoogleIdToken` and cover new-user
  signup, mixed-case Google email normalization, missing-name fallback,
  existing linked login, auto-link to a verified local user, refusal to
  auto-link an unverified local user, unverified Google email, invalid token,
  inactive linked user, concurrent same-sub sign-ins, link email mismatch, link
  conflicts, link requiring a verified Google email, unlink success,
  unlink-not-linked, refusal to unlink the only credential, Google-only
  password login, and the Google-only password-reset path. A real ID token can
  be pasted into `http-client.private.env.json` for the `.http` flow; never
  commit it.

---

### Phase 6 — Pharmacy onboarding + Super Admin approval

Status: **implemented (2026-12-11), awaiting review**.

**Endpoints**

| Method | Path                                   | Chain                                                                    |
| ------ | -------------------------------------- | ------------------------------------------------------------------------ |
| POST   | `/api/v1/pharmacies`                   | authenticate → requireVerifiedEmail → validate → createPharmacyRateLimit |
| POST   | `/api/v1/pharmacies/:id/resubmit`      | authenticate → requireVerifiedEmail → validate → createPharmacyRateLimit |
| GET    | `/api/v1/pharmacies/mine`              | authenticate → validate (works while PENDING/REJECTED)                   |
| PATCH  | `/api/v1/pharmacies/current`           | authenticate → tenant → requirePharmacyRole("ADMIN") → validate          |
| GET    | `/api/v1/admin/pharmacies`             | router-level authenticate + requireGlobalRole → validate query           |
| POST   | `/api/v1/admin/pharmacies/:id/approve` | router-level SUPER_ADMIN → validate params                               |
| POST   | `/api/v1/admin/pharmacies/:id/reject`  | router-level SUPER_ADMIN → validate `{ reason }`                         |

- `requireVerifiedEmail` always enforces D10 for pharmacy creation, regardless
  of the login verification flag.
- Create pharmacy **in one transaction**: lock the user row, enforce the pending
  cap, insert pharmacy `PENDING` + insert OWNER membership `ACTIVE` + audit
  `pharmacy.created`. OWNER membership is ACTIVE immediately; the pharmacy
  status is the gate.
- Creation safeguards:
    - `createPharmacyRateLimit` is keyed by authenticated user id, 5 attempts per
      hour with a 1-hour block, using the Redis limiter + in-memory insurance
      fallback. No Redis URL means the per-process fallback is used. Validation
      runs before the limiter, so body-validation failures do not consume the
      user's budget.
    - At most 3 `PENDING` pharmacies per OWNER. The check runs inside the creation
      transaction after `SELECT … FOR UPDATE` on the user row, so concurrent
      creations serialize. Exceeding it returns 409
      `TOO_MANY_PENDING_PHARMACIES`.
    - Resubmit uses the same limiter instance and the same pending cap.
- **Rejected → resubmit lifecycle**: `POST /pharmacies/:id/resubmit` does not
  use tenant middleware. The service requires an ACTIVE OWNER membership and
  returns 404 `PHARMACY_NOT_FOUND` to non-members/non-owners. It accepts optional
  `name`, `description`, `logoUrl` (https), `phone`, `email`, `address`, `city`,
  and `licenseNumber`; `slug` and `status` stay immutable. The update is atomic
  with `WHERE id = $1 AND status = 'REJECTED' RETURNING`; zero rows → 404 or 409
  `PHARMACY_NOT_REJECTED`. It clears `reviewNote`, `reviewedAt`, and
  `reviewedByUserId`, sets `PENDING`, and audits `pharmacy.resubmitted` with the
  previous rejection reason + changed field names. A duplicate license returns
  409 `LICENSE_NUMBER_ALREADY_EXISTS`. Resubmitted pharmacies reappear in the
  admin `PENDING` list and can be approved/rejected normally.
- Slug generation normalizes Latin names, retries collisions, and falls back to
  `pharmacy-<random hex>` when the normalized slug would be empty (Arabic and
  other non-Latin names). `licenseNumber` conflict → 409
  `LICENSE_NUMBER_ALREADY_EXISTS`; exhausted slug retries → 409 `SLUG_CONFLICT`.
  Unique violations are detected through Drizzle's wrapped transaction error.
- All Phase 6 request bodies/queries/params use `.strict()`; unknown fields
  return 400 `VALIDATION_ERROR`. Updates may change only `name`, `description`,
  `logoUrl`, `phone`, `email`, `address`, and `city`; `logoUrl` must be https.
- `GET /pharmacies/mine` returns only the caller's memberships, including
  PENDING/REJECTED, and exposes `rejectionReason` for rejected pharmacies.
- Approve/reject use one atomic
  `UPDATE … WHERE id = $1 AND status = 'PENDING' RETURNING`, then re-read only
  when zero rows changed: missing → 404 `PHARMACY_NOT_FOUND`, already reviewed →
  409 `PHARMACY_ALREADY_REVIEWED`. Concurrent approvals produce one 200 and one 409.
- Approval sets `ACTIVE`; rejection stores `reviewNote` (visible as
  `rejectionReason`). Both set `reviewedAt`/`reviewedByUserId` and write an audit
  event with `actorUserId`, `entityId`, and (for rejection) `reason` metadata.
  Rejection reasons are trimmed and must be 5–500 characters. Owner email
  notifications are deferred in this phase.
- `requireGlobalRole("SUPER_ADMIN")` is applied once at the admin router level.
- Added `src/scripts/promote-super-admin.ts`: takes an email, refuses when the
  user does not exist, updates the global role, and logs/audits the promotion.
- **Testing**: `tests/pharmacies.test.ts` covers creation, audit, unverified
  creation, license conflicts, slug retries, Arabic fallback slugs, https-only
  logos, strict fields, `/mine` isolation + `rejectionReason`, pending tenant
  blocking, owner/pharmacist/non-member updates, admin filtering/strict queries,
  regular-user admin denial, 404 vs 409, concurrent approvals, rejected →
  resubmit with review-field clearing + audit, license correction conflicts,
  non-owner/unverified resubmit denial, concurrent double resubmit, the 3-pending
  cap (including concurrent creations and resubmit), and the dedicated per-user
  sixth-request 429 rate-limit test. `.http` coverage is in `pharmacies.http` +
  `admin.http`.

### Phase 7 — Staff invitations + member management (approved 2026-12-12)

Split into **7A — invitations** and **7B — member management**. Both phases are
implemented and committed; 7B followed 7A.

#### Phase 7A — Invitations (implemented and committed 2026-12-12 in c344fcb)

**Endpoints**

| Method | Path                                              | Chain                                                                                                                       |
| ------ | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/v1/pharmacies/current/invitations`          | authenticate → tenant → requirePharmacyRole("ADMIN") → validate → user limiter (10/h) → pharmacy limiter (30/h) → controller |
| GET    | `/api/v1/pharmacies/current/invitations`          | authenticate → tenant → requirePharmacyRole("ADMIN") → validate                                                              |
| DELETE | `/api/v1/pharmacies/current/invitations/:id`      | authenticate → tenant → requirePharmacyRole("ADMIN") → validate                                                              |
| POST   | `/api/v1/invitations/accept`                      | authenticate → requireVerifiedEmail → validate → user limiter (10/h) → controller                                            |

- **Token delivery:** the raw token exists only in the invitation email and the
  accept request body. Create returns the invitation without `token` or
  `tokenHash`; accept takes `{ token }` in the body. Never put the token in a
  URL path.
- **Email link:** `${APP_URL}/invitations/accept#token=<token>` (fragment, not a
  path segment). The frontend must persist the fragment token across the
  login/register redirect; otherwise the invitation is lost.
- **Create response:** `201` with `{ invitation, emailSent }`. Email is sent
  after the transaction commits. If delivery fails, the invitation remains
  `PENDING`, the response is still `201` with `emailSent: false`, and the raw
  token is never returned.
- **Invitable roles:** `ADMIN`, `PHARMACIST`, `INVENTORY_MANAGER`. `OWNER`
  invitations are rejected at validation, and a DB `CHECK (role <> 'OWNER')`
  backs the Zod rule. An `ADMIN` actor can only invite roles strictly below
  `ADMIN`; only an `OWNER` can invite `ADMIN`.
- **Create rules:** normalized lowercase email; any existing membership (any
  status) → `409 USER_ALREADY_MEMBER`; a live pending invitation for the same
  email → `409 INVITATION_ALREADY_PENDING`; more than 20 live pending
  invitations per pharmacy → `409 TOO_MANY_PENDING_INVITATIONS`. Overdue
  `PENDING` rows are marked `EXPIRED` before these checks.
- **List:** returns only live `PENDING` invitations for the current pharmacy;
  overdue rows are lazily marked `EXPIRED` and excluded. No token or hash is
  returned.
- **Revoke:** atomic and scoped by `(id, pharmacyId)`; cross-pharmacy ids →
  `404 INVITATION_NOT_FOUND`. Already accepted/revoked → `409
  INVITATION_NOT_PENDING`; overdue → lazily `EXPIRED` + `409
  INVITATION_EXPIRED`. Sets `revokedAt` + `revokedByUserId`. `ADMIN` can revoke
  only lower-role invitations.
- **Accept:** authenticated + verified user; the invitation email must equal the
  user's email (`403 INVITATION_EMAIL_MISMATCH`). Unknown token → `404
  INVITATION_NOT_FOUND`; revoked → `409 INVITATION_REVOKED`; overdue → lazily
  `EXPIRED` + `409 INVITATION_EXPIRED`; already accepted → `409
  INVITATION_ALREADY_ACCEPTED`; existing membership → `409 USER_ALREADY_MEMBER`;
  inactive pharmacy → `409 PHARMACY_NOT_ACTIVE`. Acceptance locks the invitation
  row (`SELECT … FOR UPDATE`), creates an `ACTIVE` membership, marks the
  invitation `ACCEPTED` with `acceptedAt` + `acceptedByUserId`, and audits
  `pharmacy.invitation.accepted` in one transaction. Concurrent accepts produce
  one `200` and one `409`.
- **Rate limits:** create 10/hour/user + 30/hour/pharmacy; accept 10/hour/user,
  all with a 1-hour block. Validation runs before the limiter so invalid bodies
  do not consume the budget.
- **Audit:** `pharmacy.invitation.created`, `…revoked`, `…accepted`. Never store
  the raw token or token hash in audit metadata.
- **Logging:** pino redacts `req.body.token` and `*.token`; the console mail
  driver is the only place the link may be printed, and only in development.
- **Env:** `INVITATION_TTL_DAYS` (default 7, 1–30).
- **Testing:** `tests/invitations.test.ts` covers create/list/revoke/accept,
  role restrictions, membership conflicts, the pending cap, lazy expiry, email
  failure (`emailSent: false`), cross-pharmacy 404s, concurrent accept, rate
  limits, and token handling. `tests/logger-redaction.test.ts` proves the
  invitation token never reaches the logs. `.http` coverage lives in
  `invitations.http`.

#### Phase 7B — Member management (implemented and committed 2026-12-12 in 69e8da7)

**Endpoints**

| Method | Path                                                  | Success         | Notes                                                                                                |
| ------ | ----------------------------------------------------- | --------------- | ---------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/pharmacies/current/members`                  | `200 { members }` | OWNER/ADMIN only; includes name, email, role, status (suspended members included)                  |
| PATCH  | `/api/v1/pharmacies/current/members/:id/role`         | `200 { member }`  | body `{ role: ADMIN \| PHARMACIST \| INVENTORY_MANAGER }`; same-role → `200` no-op                  |
| POST   | `/api/v1/pharmacies/current/members/:id/suspend`      | `200 { member }`  | `ACTIVE → SUSPENDED`                                                                                 |
| POST   | `/api/v1/pharmacies/current/members/:id/reactivate`   | `200 { member }`  | `SUSPENDED → ACTIVE`                                                                                 |
| DELETE | `/api/v1/pharmacies/current/members/:id`              | `204`             | hard delete of the membership row                                                                    |
| POST   | `/api/v1/pharmacies/current/members/leave`            | `204`             | any active member; acts on the caller's own membership                                               |

- **Role matrix:** `OWNER` manages every role, including another `OWNER`
  (subject to last-owner protection). `ADMIN` manages only roles strictly below
  `ADMIN` and cannot assign `ADMIN` or `OWNER`. No promotion to `OWNER` in
  Phase 7.
- **Last-owner protection:** every mutation locks the pharmacy row
  (`SELECT … FOR UPDATE`) first, then the target membership. A mutation that
  would remove the last `ACTIVE OWNER` (demote, suspend, remove, leave) returns
  `409 LAST_OWNER_PROTECTED`. With two owners, one can be demoted, suspended,
  removed, or leave; the remaining owner is then protected. Tested with direct
  DB fixtures that insert a second `OWNER`. Ownership transfer remains a
  production prerequisite.
- **D13 revocation (implemented):** remove, suspend, and leave revoke every
  `PENDING` invitation the member created for that pharmacy in the same
  transaction. `revoked_by_user_id` is the acting user, or `NULL` when the
  member leaves. Each revocation writes `pharmacy.invitation.revoked` with
  `metadata.reason = "inviter_lost_access"`. Demotion revokes only when invite
  capability is lost (`ADMIN|OWNER → PHARMACIST|INVENTORY_MANAGER`); a same-role
  no-op or a promotion does not revoke. Invitations created by other members
  stay `PENDING`, and the old token then returns `409 INVITATION_REVOKED`.
- **Error codes:** `404 MEMBER_NOT_FOUND` for unknown/cross-pharmacy ids,
  `403 ROLE_FORBIDDEN`, `409 LAST_OWNER_PROTECTED`,
  `409 MEMBERSHIP_ALREADY_SUSPENDED`, `409 MEMBERSHIP_NOT_ACTIVE` (suspend a
  non-active member), `409 MEMBERSHIP_NOT_SUSPENDED` (reactivate a non-suspended
  member), and `400 VALIDATION_ERROR` (including `role: "OWNER"` or unknown
  fields).
- **Tenant enforcement:** a suspended member gets `403 MEMBERSHIP_NOT_ACTIVE`
  and a removed member gets `403 TENANT_ACCESS_DENIED` on the next request, even
  with a still-valid access token. Reactivation restores access.
- **Audit durability:** removal is a hard delete of the membership only. Audit
  rows use `entity_id = membership id` (no FK) and keep `actorUserId`,
  `targetUserId`, and `targetEmail` in `metadata`, so they survive membership
  deletion and deletion of either user. `actor_user_id` and `pharmacy_id` use
  `ON DELETE SET NULL`.
- **Re-invite:** a removed member has no membership row, so the same email can
  be invited again and rejoin with a new token.
- **No schema change** for 7B; `pharmacy_memberships` is unchanged and no new
  migration is needed. Tests live in `tests/members.test.ts` (31 tests) and
  `.http` coverage in `members.http`.

---

## 7. Missing items recommended (must / nice)

| Item                                    | Verdict                               | Recommendation                                                                                                                                 |
| --------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Password hashing                        | **Must decide**                       | bcrypt cost 12 (already installed); argon2id is marginally better but adds a native dep. Keep `$2b$` prefix so a future migration is possible. |
| Login lockout vs rate limit             | **Must**                              | Rate limiting is the primary control; add a soft per-account counter (e.g. 10 failures/15 min) later, not a hard global lock (DoS).            |
| `is_email_verified` enforcement         | **Must**                              | Block login until verified (flag-controlled), bypass for Google-verified emails.                                                               |
| Refresh cookie + CSRF                   | **Must**                              | httpOnly refresh cookie; access token in memory; `Origin` check on refresh/logout; no tokens in `localStorage`.                                |
| Helmet + CORS allowlist + trust proxy   | **Must**                              | Today `origin: []` blocks everything; rate limiting is wrong behind a proxy without `trust proxy`.                                             |
| Audit logs                              | **Must**                              | Table + events from Phase 2 onward; required for Phase 6 approvals.                                                                            |
| Unique refresh `token_hash` index       | **Must**                              | Replaces current non-unique index.                                                                                                             |
| Session/device management               | Nice                                  | Columns added now; endpoints in 2B.                                                                                                            |
| Staff invitations                       | **Must for a usable SaaS**            | Proposed Phase 7.                                                                                                                              |
| Email change flow                       | Nice                                  | Reuse OTP table with `EMAIL_CHANGE`.                                                                                                           |
| 2FA for SUPER_ADMIN                     | Nice now, must before real production | TOTP later.                                                                                                                                    |
| Automated tests (Vitest + supertest)    | **Strongly recommended**              | No runner exists; auth rotation/tenant isolation are exactly what manual tests miss. Adds devDeps only.                                        |
| Cleanup job (expired tokens/OTPs/audit) | Nice                                  | Scheduled query or `pg_cron` later.                                                                                                            |
| Max active sessions per user            | Nice                                  | Revoke oldest beyond 10.                                                                                                                       |
| Timing-safe login                       | Nice                                  | Dummy bcrypt compare on unknown email.                                                                                                         |
| Password breach check (HIBP)            | Nice                                  | Later.                                                                                                                                         |
| Email verification at pharmacy creation | Must decide                           | Recommendation: require it (see D10).                                                                                                          |
| Request IDs + log redaction             | **Must**                              | `pino-http` already gives `req.id`; add redaction.                                                                                             |

---

## 8. Quantities that will be added per phase (env + packages)

**Env (validated in `config/env.ts`)**

- Phase 1: `ACCESS_TOKEN_SECRET`, `ACCESS_TOKEN_TTL`, `JWT_ISSUER`,
  `JWT_AUDIENCE`
- Phase 2: `REFRESH_TOKEN_TTL_DAYS`, `REFRESH_COOKIE_NAME`, `COOKIE_SECURE`,
  `COOKIE_DOMAIN`, `REQUIRE_EMAIL_VERIFICATION`
- Phase 3: `MAIL_DRIVER`, `MAIL_FROM`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`,
  `SMTP_PASSWORD`, `OTP_HMAC_SECRET`, `OTP_TTL_MINUTES`,
  `OTP_MAX_ATTEMPTS`, `OTP_RESEND_SECONDS`, `APP_URL`
- Phase 4: `REDIS_URL`, `RATE_LIMIT_BLOCK_SECONDS`, `CORS_ORIGINS`,
  `TRUST_PROXY`
- Phase 5: `GOOGLE_CLIENT_ID` (optional; ID-token flow only, no client secret)
- Phase 7A: `INVITATION_TTL_DAYS` (default 7, range 1–30)

**Packages (approval required, nothing installed during planning)**

| Phase | Package                                   | Why                              |
| ----- | ----------------------------------------- | -------------------------------- |
| 3     | `nodemailer`, `@types/nodemailer`         | SMTP mail                        |
| 4     | `ioredis`, `rate-limiter-flexible`        | atomic counters + block duration |
| 5     | `google-auth-library`                     | verify Google ID token           |
| opt.  | `vitest`, `supertest`, `@types/supertest` | automated auth tests             |

Already present: `jsonwebtoken`, `zod`, `bcrypt`, `helmet`, `compression`,
`cors`, `cookie-parser`.

---

## 9. Decisions needed

### Approved decisions (2026-12-03)

- **D1:** all schema changes approved. Actual migrations:
  `src/db/migrations/0000_clear_jetstream.sql`,
  `src/db/migrations/0001_open_hitman.sql`, and
  `src/db/migrations/0002_pharmacy_invitations.sql`.
- **D2:** opaque refresh token + SHA-256. **D3:** cookie-only for web; body
  token allowed outside production only, for `.http` testing.
- **D4:** HMAC-SHA256 + pepper. **D5:** bcrypt cost 12.
- **D6:** Redis + `rate-limiter-flexible`. **D7:** `ip+email` 5/min → 1h block
  plus a separate per-IP limiter.
- **D8:** Google ID token verification. **D9:** explicit role list, OWNER
  always allowed.
- **D10:** block login until email is verified; require a verified email to
  create a pharmacy; `REQUIRE_EMAIL_VERIFICATION` false until Phase 3 ships,
  true afterwards.
- **D11:** 2A/2B split approved. **D12:** packages approved per phase,
  including Vitest + Supertest for rotation/reuse and tenant isolation tests.
- **D13:** seed approved. **D14:** `MAIL_DRIVER=console` allowed in
  development; production env validation must reject it.
- **D15:** remove `/admin/ping` after Phase 1 review. **D16:** commit this
  plan.
- **Adjustment:** failed login attempts are not written to `audit_logs`; they
  go through the logger only. `audit_logs` is reserved for security-relevant
  events: refresh reuse detection, password reset/change, approvals, role
  changes.

### Phase 7 decisions (approved 2026-12-12)

- **D7.1:** approved `invitation_status` + `pharmacy_invitations`, including
  `CHECK (email = lower(email))`.
- **D7.2:** accept is `POST /api/v1/invitations/accept`; the email link uses the
  `/invitations/accept#token=…` fragment. The frontend persists the token across
  the login/register redirect.
- **D7.3:** revoke returns `200` with the revoked invitation; leave is
  `POST /api/v1/pharmacies/current/members/leave` and returns `204`.
- **D7.4:** no promotion to `OWNER` in Phase 7. Last-owner protection is tested
  with direct DB fixtures; ownership transfer is required before production.
- **D7.5:** member list is OWNER/ADMIN only.
- **D7.6:** ADMIN manages only roles strictly below ADMIN.
- **D7.7:** any existing membership (any status) blocks an invitation.
- **D7.8:** `INVITATION_TTL_DAYS` (default 7).
- **D7.9:** create 10/hour/user + 30/hour/pharmacy; accept 10/hour/user.
- **D7.10:** email failure returns `201 emailSent: false`; the token is never
  returned or logged.
- **D7.11:** error codes and lazy `EXPIRED` as documented in Phase 7A.
- **D7.12:** same-role change is a `200` no-op.
- **D7.13 (changed):** revoke a member's pending invitations when they are
  removed, suspended, leave, or are demoted below invite capability; audit
  `inviter_lost_access` in the same transaction. Implemented and tested in 7B.
- **Future-schema note:** future domain tables must reference `users.id` (with
  `ON DELETE SET NULL` where the row must survive), not a membership id,
  because removal is a hard delete.
- **Ownership transfer** is a production prerequisite: the last OWNER cannot
  leave or be demoted.

### Original questions

**Blocking (DB/API):**

- **D1. Schema approval** — nullable `password_hash`; new `otp_codes`,
  `oauth_accounts`, `audit_logs`; `refresh_tokens` metadata + unique hash;
  `pharmacies` review columns. Migrations `0000_clear_jetstream.sql` through
  `0002_pharmacy_invitations.sql`. ✅/❌ per item.
- **D2. Refresh token format** — opaque random + SHA-256 (recommended) vs JWT.
- **D3. Refresh delivery** — cookie-only for web (recommended), plus optional
  body for non-browser clients? Or cookie-only everywhere?
- **D4. OTP hashing** — HMAC-SHA256 + pepper (recommended) vs bcrypt (old
  project).
- **D5. Password hashing** — bcrypt cost 12 (recommended) vs add argon2id.
- **D6. Rate-limit store** — Redis + `rate-limiter-flexible` (recommended;
  needs docker-compose + `REDIS_URL`) vs Postgres store (no new infra, more DB
  writes).
- **D7. Rate-limit key** — `ip+email` for the 5/min→1h block plus a separate
  per-IP limiter (recommended, prevents targeted account lockout) vs
  email-only.
- **D8. Google flow** — ID token verification (recommended) vs Authorization
  Code + PKCE.
- **D9. Role checks** — explicit list with OWNER always allowed (recommended)
  vs rank hierarchy where ADMIN passes lower checks.
- **D10. Email verification policy** — (a) block login until verified
  (recommended), (b) require verified email to create a pharmacy too, (c)
  config flag `REQUIRE_EMAIL_VERIFICATION` defaulting false in dev.
- **D11. Approve Phase 2 split** into 2A (register/login/me) and 2B
  (refresh/logout/sessions).

**Non-blocking but needed before the relevant phase:**

- **D12.** Add packages: `nodemailer` (P3), `ioredis` + `rate-limiter-flexible`
  (P4), `google-auth-library` (P5), optional `vitest` + `supertest`. Approve
  per phase?
- **D13.** Implement `src/db/seed.ts` with dev fixtures (super admin, 2 active
  pharmacies, 1 pending, 5 users, mixed roles/statuses) and add
  `"db:seed": "tsx src/db/seed.ts"`?
- **D14.** `MAIL_DRIVER=console` in dev logs the OTP (never in prod) —
  acceptable for `.http` testing?
- **D15.** Keep `/api/v1/admin/ping` as a permanent smoke endpoint, or remove
  it after Phase 1 testing?
- **D16.** Should this plan be committed to the repo as
  `.agents/plan/authentication.md`? (Yes — this file.)

---

## 10. Execution rules

- Implement **one phase at a time** and stop for review after each.
- Ask before creating/editing/deleting files, installing packages, generating
  or running migrations, or any non-read-only command.
- Never edit existing migrations; generate new ones with `pnpm db:generate`,
  inspect the SQL, then `pnpm db:migrate`.
- `pnpm check` must pass before a phase is considered done.
- README must list main endpoints, the auth flow, the tenant header, and note
  that `.http` files require Kulala (final documentation pass in Phase 6).
