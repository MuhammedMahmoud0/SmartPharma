# Authentication

## Model

A user is a global identity. Authentication proves who the user is; pharmacy
access is a separate authorization question answered by membership rows. The
access token deliberately carries no roles or pharmacy ids, so every protected
request re-reads the user and every tenant request re-reads the membership.

| Concern            | Implementation                                                     |
| ------------------ | ------------------------------------------------------------------ |
| Passwords          | bcrypt cost 12                                                     |
| Access token       | HS256 JWT, `sub`, `type: "access"`, `iat`, `exp`, issuer, audience |
| Access TTL         | `ACCESS_TOKEN_TTL`, default `15m`                                  |
| Refresh token      | Opaque `rt_` token, 48 random bytes, SHA-256 hash stored           |
| Refresh TTL        | `REFRESH_TOKEN_TTL_DAYS`, default 7 days                           |
| Refresh delivery   | httpOnly cookie; body fallback outside production                  |
| Email verification | Six-digit OTP, HMAC-SHA256 hash, 10-minute TTL, five attempts      |
| Password reset     | Six-digit OTP; revokes every refresh token after success           |
| Google             | Google Identity Services ID token verified server-side             |
| Sessions           | Active refresh tokens with user agent, IP, timestamps, `isCurrent` |

## Access tokens

`src/lib/jwt.ts` signs with:

```json
{
    "sub": "user-uuid",
    "type": "access",
    "iat": 1760000000,
    "exp": 1760000900,
    "iss": "smartpharma-api",
    "aud": "smartpharma-client"
}
```

Verification accepts only `HS256`, checks issuer and audience, and then checks
that `sub` is a string and `type` is `"access"`. An expired token returns
`401 TOKEN_EXPIRED`; any other verification failure returns `401 INVALID_TOKEN`.

`authenticate` reads `Authorization: Bearer <token>`, trims the token, verifies
it, and loads the user from PostgreSQL. A missing user or `is_active = false`
returns `401 ACCOUNT_UNAVAILABLE`. The loaded safe user is attached to
`req.user`; `password_hash` is never selected.

Because roles and statuses are not in the token, a suspension, global role
change, or membership change takes effect on the next request. An already-issued
access token still works until it expires unless the request fails a database
check such as `is_active` or an active membership.

## Refresh tokens and rotation

Refresh tokens are opaque, not JWTs. `generateRefreshToken()` returns
`rt_<base64url>` from 48 random bytes. Only the SHA-256 hex digest is stored in
`refresh_tokens.token_hash`.

The cookie is configured in `src/lib/refresh-cookie.ts`:

| Attribute  | Value                                           |
| ---------- | ----------------------------------------------- |
| Name       | `REFRESH_COOKIE_NAME`, default `sp_refresh`     |
| `HttpOnly` | always                                          |
| `Secure`   | `COOKIE_SECURE`; defaults to true in production |
| `SameSite` | `COOKIE_SAME_SITE`, default `lax`               |
| `Domain`   | `COOKIE_DOMAIN` when set                        |
| `Path`     | `/api/v1/auth`                                  |
| `Max-Age`  | `REFRESH_TOKEN_TTL_DAYS` days                   |

The cookie path means browsers send it only to auth routes. Frontend requests
that rely on it must use credentials. Outside production, `refresh` and
`logout` also accept `{ "refreshToken": "rt_..." }` in the body so `.http`
collections and tests can replay a token without a cookie jar. The cookie is
read first; a stale cookie wins over a body token. Production ignores body
tokens.

`POST /api/v1/auth/refresh` runs one transaction:

1. Hash the presented token and lock the row with `SELECT ... FOR UPDATE`.
2. No row → `401 INVALID_REFRESH_TOKEN`.
3. Row is revoked and has `replaced_by_token_id` → reuse detected: revoke all
   active refresh tokens for the user, write `auth.refresh.reuse_detected`, and
   return `401 REFRESH_TOKEN_REUSE`.
4. Row is revoked without a replacement → `401 INVALID_REFRESH_TOKEN`.
5. Row expired → revoke it and return `401 REFRESH_TOKEN_EXPIRED`.
6. User missing or inactive → revoke all active tokens and return
   `401 ACCOUNT_UNAVAILABLE`.
7. Otherwise insert a new token, set the old row's `revoked_at`,
   `replaced_by_token_id`, and `last_used_at`, and return a new access/refresh
   pair.

The reuse rule is strict. Two concurrent refreshes with the same token produce
one success and one `REFRESH_TOKEN_REUSE`, and the reuse handler revokes the
newly issued token too. Clients should single-flight refresh requests. There is
no grace window.

## Registration and login

### Register

`POST /api/v1/auth/register` accepts:

```json
{
    "firstName": "Nora",
    "lastName": "New",
    "email": "nora@example.com",
    "password": "StrongPass123!",
    "phone": "+20100000000"
}
```

- Email is trimmed and lowercased. The database email uniqueness is
  case-sensitive; application writes normalize it.
- Password must be at least 10 characters and at most 72 UTF-8 bytes.
- `phone` is optional, 7–20 characters after trimming.
- The response is `201` with the safe user and no tokens.
- A duplicate email returns `409 EMAIL_ALREADY_EXISTS`. A concurrent unique
  violation is translated to the same response.
- Registration creates an `EMAIL_VERIFICATION` OTP and sends it after the
  insert. A mail failure is logged and does not make registration fail.
- Login is required to obtain a session.

### Login

`POST /api/v1/auth/login` accepts `email` and `password`.

- The service loads the user by normalized email.
- If the user is missing, has no password hash, or the password does not match,
  it performs a dummy bcrypt compare and returns the same
  `401 INVALID_CREDENTIALS` response. This keeps timing and error messages from
  revealing whether an account exists.
- Inactive users also receive `INVALID_CREDENTIALS` for password login.
- If `REQUIRE_EMAIL_VERIFICATION=true` and the user is not verified, login
  returns `403 EMAIL_NOT_VERIFIED`.
- Success returns `200` with an access token, the safe user, and the refresh
  cookie. Outside production the body also contains `refreshToken`.
- The response shape is shared with Google sign-in and refresh.

The code default for `REQUIRE_EMAIL_VERIFICATION` is `false`; `.env.example`
sets it to `true`. Pharmacy creation and invitation acceptance always enforce
verification regardless of this flag.

## Email verification OTP

`src/modules/auth/otp/otp.service.ts` implements verification and reset codes.

| Setting             | Behavior                                                 |
| ------------------- | -------------------------------------------------------- |
| Code format         | Six digits from `crypto.randomInt`                       |
| Hash                | HMAC-SHA256 with `OTP_HMAC_SECRET`                       |
| Comparison          | `timingSafeEqual`                                        |
| TTL                 | `OTP_TTL_MINUTES`, default 10                            |
| Attempts            | `OTP_MAX_ATTEMPTS`, default 5                            |
| Resend cooldown     | `OTP_RESEND_SECONDS`, default 60                         |
| Active rows         | One per `(user_id, purpose)` where `consumed_at IS NULL` |
| New issue           | Updates the active row in place, resets `attempts` to 0  |
| Success             | Deletes the OTP row                                      |
| Expired / exhausted | Deletes the row                                          |

The `otp_codes.consumed_at` column and the partial unique index exist in the
schema, but the current service deletes rows on success and never sets
`consumed_at`. In practice the partial index still enforces one live code per
user and purpose.

### Verify email

`POST /api/v1/auth/email/verify` accepts `{ "email": "...", "code": "123456" }`.

- Unknown email → `400 OTP_INVALID`.
- Already verified → returns the user without checking the code.
- Missing active code → `400 OTP_INVALID`.
- Expired code → deletes it and returns `400 OTP_EXPIRED`.
- Attempts already at the maximum → deletes it and returns
  `400 OTP_ATTEMPTS_EXCEEDED`.
- Wrong code → increments attempts and returns `400 OTP_INVALID`.
- Correct code → deletes it, marks the user verified, writes
  `auth.email.verified`, and returns `200` with the safe user.

### Resend verification

`POST /api/v1/auth/email/resend` accepts `{ "email": "..." }`.

- Unknown, inactive, or already verified accounts receive the same `202`
  generic response.
- An active unverified account gets a new code unless the cooldown is active.
- Cooldown returns `429 OTP_RESEND_COOLDOWN` with `Retry-After`.
- The endpoint is rate-limited by IP and email.

### Password reset

`POST /api/v1/auth/password/forgot` accepts `{ "email": "..." }`.

- Always returns `202` with the same generic message. Unknown or inactive
  accounts are ignored.
- Known active accounts get a `PASSWORD_RESET` OTP. A cooldown silently skips
  sending another email; the endpoint still returns `202`.

`POST /api/v1/auth/password/reset` accepts `{ email, code, password }`.

- Unknown or inactive account, missing code, wrong code, expired code, and
  exhausted attempts follow the same OTP error mapping as verification.
- Success hashes the new password, revokes every active refresh token for the
  user, writes `auth.password.reset`, clears the refresh cookie, and returns
  `200` with `{ "status": "success", "message": "Password updated." }`.
- Existing access tokens remain valid until they expire.

### Password change

`POST /api/v1/auth/password/change` requires authentication and accepts
`{ currentPassword, newPassword }`.

- A user without a local password (Google-only) or a wrong current password
  receives `400 INVALID_CURRENT_PASSWORD`.
- Success updates the hash, revokes every other refresh token while keeping the
  current session when its raw token is presented, writes
  `auth.password.changed`, and returns `204`.
- The endpoint requires a trusted origin because it uses the cookie.

## Google sign-in

Google sign-in uses the ID-token flow. The frontend obtains an ID token from
Google Identity Services and sends it to the API. The API verifies it with
`google-auth-library` using `GOOGLE_CLIENT_ID` as the audience. Google access
and refresh tokens are never stored.

If `GOOGLE_CLIENT_ID` is unset, all Google endpoints return
`503 GOOGLE_NOT_CONFIGURED`. An invalid token returns
`401 GOOGLE_TOKEN_INVALID`. A Google email that is not verified returns
`401 GOOGLE_EMAIL_NOT_VERIFIED`.

### `POST /api/v1/auth/google`

Resolution order:

1. Existing `oauth_accounts(provider, provider_account_id)` → log in that user
   if active; otherwise `401 ACCOUNT_UNAVAILABLE`.
2. Email matches a local active and verified user → link the Google identity and
   log in.
3. Email matches an unverified local user → do **not** auto-link; return
   `409 GOOGLE_ACCOUNT_CONFLICT`. This prevents an attacker from pre-registering
   an email and later taking over an account through Google.
4. No match → create a user with `password_hash = NULL`,
   `is_email_verified = true`, and an OAuth row in one transaction; write
   `auth.google.signup`.

Concurrent requests that lose a unique constraint race re-read the winning rows
and continue, so two sign-ins for the same new Google subject converge on one
user and one OAuth row.

Names fall back to Google's `given_name`/`family_name`, the full `name`, the
email local part, or `Google`/`User`, and are truncated to 100 characters. Email
is lowercased.

### `POST /api/v1/auth/google/link`

Requires authentication and a verified Google email. The Google email must
match the authenticated user's email; otherwise `409 GOOGLE_EMAIL_MISMATCH`.

- Relinking the same Google subject is idempotent.
- A different Google identity already linked to the user returns
  `409 GOOGLE_ALREADY_LINKED`.
- A Google subject owned by another user returns
  `409 GOOGLE_ACCOUNT_CONFLICT`.
- A successful link marks the local email verified because Google proved
  ownership, and writes `auth.google.linked`.

### `DELETE /api/v1/auth/google`

Requires authentication.

- Success removes the OAuth row, writes `auth.google.unlinked`, and returns
  `204`.
- Nothing linked → `404 GOOGLE_NOT_LINKED`.
- No local password → `409 GOOGLE_ONLY_CREDENTIAL`; the user must set a password
  through the reset flow first.

### Google-only users

Password login for a user with `password_hash = NULL` returns
`INVALID_CREDENTIALS` using the dummy hash. The forgot/reset flow works for
Google-only users and sets a local password.

## Sessions and logout

### `GET /api/v1/auth/sessions`

Requires authentication. Returns active refresh tokens that are not revoked and
not expired, newest first:

```json
{
    "status": "success",
    "data": {
        "sessions": [
            {
                "id": "session-uuid",
                "userAgent": "Mozilla/5.0 ...",
                "ipAddress": "203.0.113.10",
                "createdAt": "2026-12-12T10:00:00.000Z",
                "lastUsedAt": "2026-12-12T10:00:00.000Z",
                "expiresAt": "2026-12-19T10:00:00.000Z",
                "isCurrent": true
            }
        ]
    }
}
```

The token hash is never returned. `isCurrent` is true when the request presents
the same raw refresh token in the cookie or, outside production, the body.

### `DELETE /api/v1/auth/sessions/:id`

Requires authentication and a UUID path parameter. Only the caller's own
session can be revoked. Unknown or other-user ids return `404 NOT_FOUND`.
Revoking the current session also clears the refresh cookie. Returns `204`.

This route does not use `requireTrustedOrigin`; see
[known-limitations.md](known-limitations.md).

### `POST /api/v1/auth/logout`

Reads the refresh token from the cookie or, outside production, the body. If a
token is present it is revoked. The cookie is cleared and the response is
`204`. Logging out without a token is still `204`; the operation is idempotent.

### `POST /api/v1/auth/logout-all`

Requires authentication. Revokes every active refresh token for the user,
clears the cookie, and returns `204`.

Logout and logout-all do not invalidate already-issued access tokens. Access
tokens expire after `ACCESS_TOKEN_TTL`.

## `GET /api/v1/auth/me`

Requires authentication. Returns the safe user and every pharmacy membership,
ordered by pharmacy name:

```json
{
    "status": "success",
    "data": {
        "user": {
            "id": "user-uuid",
            "firstName": "Omar",
            "lastName": "Owner",
            "email": "owner.a@smartpharma.dev",
            "phone": "+10000000002",
            "globalRole": "USER",
            "isEmailVerified": true,
            "isActive": true,
            "createdAt": "2026-12-12T10:00:00.000Z",
            "updatedAt": "2026-12-12T10:00:00.000Z"
        },
        "memberships": [
            {
                "pharmacyId": "11111111-1111-4111-8111-111111111111",
                "name": "Alpha Pharmacy",
                "slug": "alpha-pharmacy",
                "pharmacyStatus": "ACTIVE",
                "role": "OWNER",
                "membershipStatus": "ACTIVE"
            }
        ]
    }
}
```

The membership list includes non-active pharmacies and memberships; the client
uses `pharmacyStatus`, `membershipStatus`, and `role` to decide which tenant
switches are usable. The tenant middleware enforces the final gate.

## Authentication error codes

| Code                        | Status | Meaning                                                        |
| --------------------------- | -----: | -------------------------------------------------------------- |
| `UNAUTHORIZED`              |    401 | Missing bearer token or missing authenticated user             |
| `TOKEN_EXPIRED`             |    401 | Access JWT expired                                             |
| `INVALID_TOKEN`             |    401 | Access JWT invalid                                             |
| `ACCOUNT_UNAVAILABLE`       |    401 | User missing or inactive during token/refresh/Google handling  |
| `INVALID_CREDENTIALS`       |    401 | Wrong email/password or no local password                      |
| `EMAIL_NOT_VERIFIED`        |    403 | Verification required before login or protected action         |
| `EMAIL_ALREADY_EXISTS`      |    409 | Registration email conflict                                    |
| `INVALID_REFRESH_TOKEN`     |    401 | Missing, unknown, or revoked refresh token without replacement |
| `REFRESH_TOKEN_REUSE`       |    401 | Already-rotated refresh token replayed                         |
| `REFRESH_TOKEN_EXPIRED`     |    401 | Refresh token past `expires_at`                                |
| `OTP_INVALID`               |    400 | Unknown code, wrong code, or unknown account                   |
| `OTP_EXPIRED`               |    400 | Code exists but is past its TTL                                |
| `OTP_ATTEMPTS_EXCEEDED`     |    400 | Code reached `OTP_MAX_ATTEMPTS`                                |
| `OTP_RESEND_COOLDOWN`       |    429 | Resend requested inside `OTP_RESEND_SECONDS`                   |
| `INVALID_CURRENT_PASSWORD`  |    400 | Change-password current password is wrong                      |
| `GOOGLE_NOT_CONFIGURED`     |    503 | `GOOGLE_CLIENT_ID` is not set                                  |
| `GOOGLE_TOKEN_INVALID`      |    401 | Google ID token verification failed                            |
| `GOOGLE_EMAIL_NOT_VERIFIED` |    401 | Google profile email is not verified                           |
| `GOOGLE_ACCOUNT_CONFLICT`   |    409 | Google identity conflicts with an existing account             |
| `GOOGLE_ALREADY_LINKED`     |    409 | Explicit link when another Google identity is already linked   |
| `GOOGLE_EMAIL_MISMATCH`     |    409 | Google email does not match the local account                  |
| `GOOGLE_ONLY_CREDENTIAL`    |    409 | Cannot unlink the only credential                              |
| `GOOGLE_NOT_LINKED`         |    404 | No Google account is linked                                    |
| `UNTRUSTED_ORIGIN`          |    403 | `Origin` is not in `CORS_ORIGINS`                              |
| `RATE_LIMITED`              |    429 | A limiter blocked the request; `Retry-After` is set            |
| `VALIDATION_ERROR`          |    400 | Zod validation failed; `details` lists field errors            |

## Audit events

Authentication writes these `audit_logs.action` values:

- `auth.email.verified`
- `auth.password.reset`
- `auth.password.changed`
- `auth.refresh.reuse_detected`
- `auth.google.signup`
- `auth.google.linked`
- `auth.google.unlinked`

Successful and failed password logins are not written to `audit_logs`; failures
go to the application logger. Audit metadata never contains tokens, OTP codes,
passwords, or raw request bodies.

## Configuration

Relevant variables: `ACCESS_TOKEN_SECRET`, `ACCESS_TOKEN_TTL`, `JWT_ISSUER`,
`JWT_AUDIENCE`, `REFRESH_TOKEN_TTL_DAYS`, `REFRESH_COOKIE_NAME`,
`COOKIE_SECURE`, `COOKIE_DOMAIN`, `COOKIE_SAME_SITE`,
`REQUIRE_EMAIL_VERIFICATION`, `MAIL_DRIVER`, `MAIL_FROM`, `SMTP_*`,
`OTP_HMAC_SECRET`, `OTP_TTL_MINUTES`, `OTP_MAX_ATTEMPTS`,
`OTP_RESEND_SECONDS`, `APP_URL`, `GOOGLE_CLIENT_ID`.

## Related documents

- [Authorization](authorization.md)
- [Multi-tenancy](multi-tenancy.md)
- [Security](security.md)
- [API reference](api-reference.md)
- [Testing](testing.md)
