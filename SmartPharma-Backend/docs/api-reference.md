# API Reference

## Conventions

- Base URL: `http://localhost:4000/api/v1` in development.
- Health check: `GET /api/health` (not versioned).
- JSON request and response bodies.
- Dates are ISO-8601 strings in responses.
- Authentication uses `Authorization: Bearer <access-token>`.
- Tenant routes also require `X-Pharmacy-Id: <pharmacy-uuid>`.
- Browser clients that use the refresh cookie must send credentials.
- A successful response uses `{ "status": "success", "data": ... }` unless the
  endpoint returns `204 No Content`.
- Errors use the shape below. `code` is the stable value clients should branch
  on; `message` is for humans.

```json
{
    "status": "fail",
    "message": "Validation failed",
    "code": "VALIDATION_ERROR",
    "details": [{ "field": "body.email", "message": "Invalid email" }],
    "requestId": "req-1"
}
```

`stack` is present only outside production. Unknown routes return
`404 NOT_FOUND`. Invalid JSON returns `400 INVALID_JSON`. A body larger than
100 KB returns `413 PAYLOAD_TOO_LARGE`. Unexpected errors return
`500 INTERNAL_ERROR`; production hides the original message.

Rate-limited responses are `429` with `Retry-After` in seconds. The OTP resend
cooldown can return `429 OTP_RESEND_COOLDOWN`; other limiters return
`429 RATE_LIMITED`.

Most Phase 6 and 7 request schemas are `.strict()`: unknown body, query, or
path fields return `400 VALIDATION_ERROR`. Authentication schemas use plain Zod
objects, so unknown fields are stripped instead of rejected.

Examples use `"..."` to mark fields omitted for brevity; it is not a literal
response member.

## Common headers

```http
Content-Type: application/json
Authorization: Bearer <access-token>
X-Pharmacy-Id: <pharmacy-uuid>
```

The refresh cookie is:

```http
Cookie: sp_refresh=<opaque-refresh-token>
```

Outside production, `refresh` and `logout` also accept
`{ "refreshToken": "rt_..." }` in the body. The cookie is read first.

## Endpoint index

| Method   | Path                                         | Authentication       | Tenant | Rate limit                      |
| -------- | -------------------------------------------- | -------------------- | :----: | ------------------------------- |
| `GET`    | `/api/health`                                | Public               |   No   | No                              |
| `POST`   | `/auth/register`                             | Public               |   No   | 5/min IP                        |
| `POST`   | `/auth/login`                                | Public               |   No   | 20/min IP + 5/min IP/email      |
| `POST`   | `/auth/google`                               | Public               |   No   | 10/min IP                       |
| `POST`   | `/auth/google/link`                          | Bearer               |   No   | 10/min IP                       |
| `DELETE` | `/auth/google`                               | Bearer               |   No   | 10/min IP                       |
| `POST`   | `/auth/refresh`                              | Cookie or body token |   No   | 30/min IP                       |
| `POST`   | `/auth/logout`                               | Cookie or body token |   No   | No                              |
| `POST`   | `/auth/email/verify`                         | Public               |   No   | 10/min IP                       |
| `POST`   | `/auth/email/resend`                         | Public               |   No   | 5/min IP/email                  |
| `POST`   | `/auth/password/forgot`                      | Public               |   No   | 5/min IP/email                  |
| `POST`   | `/auth/password/reset`                       | Public               |   No   | 5/min IP                        |
| `POST`   | `/auth/password/change`                      | Bearer               |   No   | No                              |
| `GET`    | `/auth/me`                                   | Bearer               |   No   | No                              |
| `POST`   | `/auth/logout-all`                           | Bearer               |   No   | No                              |
| `GET`    | `/auth/sessions`                             | Bearer               |   No   | No                              |
| `DELETE` | `/auth/sessions/:id`                         | Bearer               |   No   | No                              |
| `POST`   | `/pharmacies`                                | Bearer + verified    |   No   | 5/hour user                     |
| `GET`    | `/pharmacies/mine`                           | Bearer               |   No   | No                              |
| `GET`    | `/pharmacies/current`                        | Bearer               |  Yes   | No                              |
| `PATCH`  | `/pharmacies/current`                        | Bearer               |  Yes   | No                              |
| `POST`   | `/pharmacies/:id/resubmit`                   | Bearer + verified    |   No   | 5/hour user                     |
| `POST`   | `/pharmacies/current/invitations`            | Bearer               |  Yes   | 10/hour user + 30/hour pharmacy |
| `GET`    | `/pharmacies/current/invitations`            | Bearer               |  Yes   | No                              |
| `DELETE` | `/pharmacies/current/invitations/:id`        | Bearer               |  Yes   | No                              |
| `POST`   | `/invitations/accept`                        | Bearer + verified    |   No   | 10/hour user                    |
| `GET`    | `/pharmacies/current/members`                | Bearer               |  Yes   | No                              |
| `PATCH`  | `/pharmacies/current/members/:id/role`       | Bearer               |  Yes   | No                              |
| `POST`   | `/pharmacies/current/members/:id/suspend`    | Bearer               |  Yes   | No                              |
| `POST`   | `/pharmacies/current/members/:id/reactivate` | Bearer               |  Yes   | No                              |
| `DELETE` | `/pharmacies/current/members/:id`            | Bearer               |  Yes   | No                              |
| `POST`   | `/pharmacies/current/members/leave`          | Bearer               |  Yes   | No                              |
| `GET`    | `/admin/pharmacies`                          | Bearer + SUPER_ADMIN |   No   | No                              |
| `POST`   | `/admin/pharmacies/:id/approve`              | Bearer + SUPER_ADMIN |   No   | No                              |
| `POST`   | `/admin/pharmacies/:id/reject`               | Bearer + SUPER_ADMIN |   No   | No                              |

The tenant column means `X-Pharmacy-Id` is required and tenant role gates apply.
See [authorization.md](authorization.md) for the role rules behind each tenant
route.

## Health

### `GET /api/health`

Public, no version prefix.

```json
{
    "status": "Ok",
    "timestamp": "2026-12-12T10:00:00.000Z",
    "uptime": 123.45
}
```

## Authentication

### `POST /auth/register`

Public. Rate limit: 5 requests per 60 seconds per IP; the limiter runs before
validation.

```json
{
    "firstName": "Nora",
    "lastName": "New",
    "email": "nora@example.com",
    "password": "StrongPass123!",
    "phone": "+20100000000"
}
```

`phone` is optional. Password must be at least 10 characters and at most 72
UTF-8 bytes.

Response `201`:

```json
{
    "status": "success",
    "data": {
        "user": {
            "id": "user-uuid",
            "firstName": "Nora",
            "lastName": "New",
            "email": "nora@example.com",
            "phone": "+20100000000",
            "globalRole": "USER",
            "isEmailVerified": false,
            "isActive": true,
            "createdAt": "2026-12-12T10:00:00.000Z",
            "updatedAt": "2026-12-12T10:00:00.000Z"
        }
    }
}
```

No tokens are issued by registration. A verification OTP is sent after the
insert. Errors: `400 VALIDATION_ERROR`, `409 EMAIL_ALREADY_EXISTS`,
`429 RATE_LIMITED`.

### `POST /auth/login`

Public. The per-IP limiter (20/min) runs before validation; the per-IP+email
limiter (5/min) runs after validation. Both have a one-hour block.

```json
{
    "email": "owner.a@smartpharma.dev",
    "password": "Dev123456!"
}
```

The password above is the seeded development credential only.

Response `200` and `Set-Cookie: sp_refresh=...`:

```json
{
    "status": "success",
    "data": {
        "accessToken": "<jwt>",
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
        }
    }
}
```

Outside production the response also includes `data.refreshToken`. Production
is cookie-only.

Errors: `401 INVALID_CREDENTIALS`, `403 EMAIL_NOT_VERIFIED` when
`REQUIRE_EMAIL_VERIFICATION=true`, `400 VALIDATION_ERROR`,
`429 RATE_LIMITED`.

### `POST /auth/google`

Public; requires a trusted origin. Rate limit: 10/min IP. Body:

```json
{
    "idToken": "<google-id-token>"
}
```

Success returns the same session envelope as login and sets the refresh cookie.
Errors: `503 GOOGLE_NOT_CONFIGURED`, `401 GOOGLE_TOKEN_INVALID`,
`401 GOOGLE_EMAIL_NOT_VERIFIED`, `401 ACCOUNT_UNAVAILABLE`,
`409 GOOGLE_ACCOUNT_CONFLICT`, `403 UNTRUSTED_ORIGIN`, `429 RATE_LIMITED`.

### `POST /auth/google/link`

Bearer auth, trusted origin, 10/min IP. Body is the same `{ idToken }`. Success
returns `{ "data": { "user": ... } }` and marks the local email verified.

Errors: `401 GOOGLE_TOKEN_INVALID`, `401 GOOGLE_EMAIL_NOT_VERIFIED`,
`403 UNTRUSTED_ORIGIN`, `409 GOOGLE_EMAIL_MISMATCH`,
`409 GOOGLE_ALREADY_LINKED`, `409 GOOGLE_ACCOUNT_CONFLICT`,
`503 GOOGLE_NOT_CONFIGURED`.

### `DELETE /auth/google`

Bearer auth, trusted origin, 10/min IP. Success is `204`.

Errors: `403 UNTRUSTED_ORIGIN`, `404 GOOGLE_NOT_LINKED`,
`409 GOOGLE_ONLY_CREDENTIAL`.

### `POST /auth/refresh`

Trusted origin, 30/min IP. Reads `sp_refresh` from the cookie; outside production
also accepts:

```json
{
    "refreshToken": "rt_..."
}
```

Success returns the login session envelope and rotates both tokens. Errors:
`401 INVALID_REFRESH_TOKEN`, `401 REFRESH_TOKEN_REUSE`,
`401 REFRESH_TOKEN_EXPIRED`, `401 ACCOUNT_UNAVAILABLE`,
`403 UNTRUSTED_ORIGIN`, `400 VALIDATION_ERROR`, `429 RATE_LIMITED`.

Concurrent refreshes with the same token are not given a grace window.

### `POST /auth/logout`

Trusted origin. Accepts an optional body token outside production; the cookie is
read first. Revokes the presented token if present, clears the cookie, and
returns `204` even when no token is supplied. Errors:
`400 VALIDATION_ERROR`, `403 UNTRUSTED_ORIGIN`.

### `POST /auth/email/verify`

Public. Rate limit: 10/min IP; runs before validation.

```json
{
    "email": "nora@example.com",
    "code": "123456"
}
```

Response `200`:

```json
{
    "status": "success",
    "data": {
        "user": {
            "id": "user-uuid",
            "isEmailVerified": true,
            "...": "remaining safe user fields"
        }
    }
}
```

Errors: `400 OTP_INVALID`, `400 OTP_EXPIRED`,
`400 OTP_ATTEMPTS_EXCEEDED`, `400 VALIDATION_ERROR`, `429 RATE_LIMITED`.

### `POST /auth/email/resend`

Public. Validation runs before the 5/min IP+email limiter.

```json
{
    "email": "nora@example.com"
}
```

Always returns `202` for unknown, inactive, and already-verified accounts.
An active unverified account is sent a new code unless the cooldown is active.
Errors: `429 OTP_RESEND_COOLDOWN`, `429 RATE_LIMITED`, `400 VALIDATION_ERROR`.

### `POST /auth/password/forgot`

Public. Validation runs before the 5/min IP+email limiter.

```json
{
    "email": "nora@example.com"
}
```

Always returns `202` with a generic message. A known active account gets an OTP
unless the cooldown is active; the cooldown is silent on this endpoint. Errors:
`429 RATE_LIMITED`, `400 VALIDATION_ERROR`.

### `POST /auth/password/reset`

Trusted origin. Rate limit: 5/min IP; runs before validation.

```json
{
    "email": "nora@example.com",
    "code": "123456",
    "password": "NewStrongPass123!"
}
```

Response `200`:

```json
{
    "status": "success",
    "message": "Password updated."
}
```

Success revokes every refresh token, clears the refresh cookie, and writes the
reset audit event. Errors: `400 OTP_INVALID`, `400 OTP_EXPIRED`,
`400 OTP_ATTEMPTS_EXCEEDED`, `400 VALIDATION_ERROR`, `403 UNTRUSTED_ORIGIN`,
`429 RATE_LIMITED`.

### `POST /auth/password/change`

Bearer auth and trusted origin.

```json
{
    "currentPassword": "OldStrongPass123!",
    "newPassword": "NewStrongPass123!"
}
```

Success is `204`. It revokes every other refresh token and keeps the current
session when its raw token is presented. Errors:
`400 INVALID_CURRENT_PASSWORD`, `400 VALIDATION_ERROR`,
`401 UNAUTHORIZED`, `403 UNTRUSTED_ORIGIN`.

### `GET /auth/me`

Bearer auth. Returns the safe user and all memberships:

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

Errors: `401 UNAUTHORIZED`.

### `POST /auth/logout-all`

Bearer auth and trusted origin. Revokes every active refresh token for the user,
clears the cookie, and returns `204`.

Errors: `401 UNAUTHORIZED`, `403 UNTRUSTED_ORIGIN`.

### `GET /auth/sessions`

Bearer auth. Returns active, unexpired refresh sessions, newest first.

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

Errors: `401 UNAUTHORIZED`.

### `DELETE /auth/sessions/:id`

Bearer auth. `id` must be a UUID. Only the caller's own session can be revoked.
Unknown or other-user ids return `404 NOT_FOUND`. Revoking the current session
also clears the refresh cookie. Success is `204`.

This route does not use `requireTrustedOrigin`.

## Pharmacies

### `POST /pharmacies`

Bearer auth and verified email. Validation runs before the 5/hour per-user
limiter, which has a one-hour block.

```json
{
    "name": "Alpha Pharmacy",
    "description": "Community pharmacy",
    "logoUrl": "https://cdn.example.com/logo.png",
    "phone": "+20100000000",
    "email": "alpha@example.com",
    "address": "1 Alpha Street",
    "city": "Cairo",
    "licenseNumber": "LIC-ALPHA-001"
}
```

`description`, `logoUrl`, and `email` are optional. `logoUrl` must use `https`.
The body is `.strict()`.

Response `201`:

```json
{
    "status": "success",
    "data": {
        "pharmacy": {
            "id": "pharmacy-uuid",
            "name": "Alpha Pharmacy",
            "slug": "alpha-pharmacy",
            "description": "Community pharmacy",
            "logoUrl": "https://cdn.example.com/logo.png",
            "phone": "+20100000000",
            "email": "alpha@example.com",
            "address": "1 Alpha Street",
            "city": "Cairo",
            "licenseNumber": "LIC-ALPHA-001",
            "status": "PENDING",
            "reviewNote": null,
            "reviewedAt": null,
            "reviewedByUserId": null,
            "createdAt": "2026-12-12T10:00:00.000Z",
            "updatedAt": "2026-12-12T10:00:00.000Z"
        },
        "membership": {
            "id": "membership-uuid",
            "userId": "user-uuid",
            "pharmacyId": "pharmacy-uuid",
            "role": "OWNER",
            "status": "ACTIVE",
            "createdAt": "2026-12-12T10:00:00.000Z",
            "updatedAt": "2026-12-12T10:00:00.000Z"
        }
    }
}
```

Errors: `400 VALIDATION_ERROR`, `403 EMAIL_NOT_VERIFIED`,
`409 LICENSE_NUMBER_ALREADY_EXISTS`, `409 TOO_MANY_PENDING_PHARMACIES`,
`409 SLUG_CONFLICT`, `429 RATE_LIMITED`.

### `GET /pharmacies/mine`

Bearer auth. No tenant header. Query, body, and params must be empty/strict.
Returns every membership, newest first, with a `rejectionReason` derived from
`reviewNote` for rejected pharmacies.

```json
{
    "status": "success",
    "data": {
        "pharmacies": [
            {
                "pharmacy": {
                    "id": "pharmacy-uuid",
                    "name": "Rejected Pharmacy",
                    "slug": "rejected-pharmacy",
                    "status": "REJECTED",
                    "reviewNote": "License number could not be verified",
                    "...": "other pharmacy fields"
                },
                "membership": {
                    "id": "membership-uuid",
                    "role": "OWNER",
                    "status": "ACTIVE",
                    "...": "other membership fields"
                },
                "rejectionReason": "License number could not be verified"
            }
        ]
    }
}
```

Errors: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`.

### `GET /pharmacies/current`

Bearer auth and tenant. Returns:

```json
{
    "status": "success",
    "data": {
        "pharmacy": { "...": "full pharmacy row" },
        "membership": { "...": "full membership row" }
    }
}
```

Errors: `400 TENANT_REQUIRED`, `400 INVALID_TENANT_HEADER`,
`403 TENANT_ACCESS_DENIED`, `403 MEMBERSHIP_NOT_ACTIVE`,
`403 PHARMACY_NOT_ACTIVE`.

### `PATCH /pharmacies/current`

Bearer auth, tenant, and the `ADMIN` role gate (OWNER passes). At least one of
`name`, `description`, `logoUrl`, `phone`, `email`, `address`, or `city` is
required. The body is `.strict()`; `slug`, `status`, `licenseNumber`, and review
fields are rejected.

```json
{
    "phone": "+20100000001",
    "city": "Giza"
}
```

Response `200` with `{ "data": { "pharmacy": ... } }`.

Errors: `400 VALIDATION_ERROR`, `403 ROLE_FORBIDDEN`, tenant errors,
`404 PHARMACY_NOT_FOUND`.

### `POST /pharmacies/:id/resubmit`

Bearer auth and verified email. Uses an active OWNER membership lookup rather
than the tenant middleware. Body accepts optional `name`, `description`,
`logoUrl`, `phone`, `email`, `address`, `city`, and `licenseNumber`; it is
`.strict()`. `slug`, `status`, and review fields are not accepted.

Success `200` sets `status = PENDING` and clears the review fields.

Errors: `400 VALIDATION_ERROR`, `403 EMAIL_NOT_VERIFIED`,
`404 PHARMACY_NOT_FOUND` (also for non-owners/non-members),
`409 PHARMACY_NOT_REJECTED`, `409 TOO_MANY_PENDING_PHARMACIES`,
`409 LICENSE_NUMBER_ALREADY_EXISTS`, `429 RATE_LIMITED`.

## Invitations

### `POST /pharmacies/current/invitations`

Bearer auth, tenant, `ADMIN` gate, then validation, then the 10/hour per-user and
30/hour per-pharmacy limiters. Body:

```json
{
    "email": "invitee@example.com",
    "role": "PHARMACIST"
}
```

`role` is `ADMIN`, `PHARMACIST`, or `INVENTORY_MANAGER`. `OWNER` is rejected.

Response `201`:

```json
{
    "status": "success",
    "data": {
        "invitation": {
            "id": "invitation-uuid",
            "email": "invitee@example.com",
            "role": "PHARMACIST",
            "status": "PENDING",
            "invitedByUserId": "user-uuid",
            "expiresAt": "2026-12-19T10:00:00.000Z",
            "acceptedAt": null,
            "acceptedByUserId": null,
            "revokedAt": null,
            "revokedByUserId": null,
            "createdAt": "2026-12-12T10:00:00.000Z",
            "updatedAt": "2026-12-12T10:00:00.000Z"
        },
        "emailSent": true
    }
}
```

`emailSent: false` means the database invitation exists but delivery failed.
The raw token is never returned.

Errors: `400 VALIDATION_ERROR`, `403 ROLE_FORBIDDEN`, tenant errors,
`409 USER_ALREADY_MEMBER`, `409 INVITATION_ALREADY_PENDING`,
`409 TOO_MANY_PENDING_INVITATIONS`, `429 RATE_LIMITED`.

### `GET /pharmacies/current/invitations`

Bearer auth, tenant, `ADMIN` gate. Marks overdue pending invitations `EXPIRED`
and returns the remaining pending invitations, newest first.

```json
{
    "status": "success",
    "data": {
        "invitations": ["..."]
    }
}
```

Errors: `403 ROLE_FORBIDDEN`, tenant errors.

### `DELETE /pharmacies/current/invitations/:id`

Bearer auth, tenant, `ADMIN` gate. `id` must be a UUID. The invitation must
belong to the current pharmacy. The actor must be able to manage the target
role.

Success `200` with `{ "data": { "invitation": ... } }` and
`status = REVOKED`.

Errors: `404 INVITATION_NOT_FOUND`, `403 ROLE_FORBIDDEN`,
`409 INVITATION_EXPIRED`, `409 INVITATION_NOT_PENDING`.

### `POST /invitations/accept`

Bearer auth and verified email. Validation runs before the 10/hour per-user
limiter.

```json
{
    "token": "inv_..."
}
```

Success `200`:

```json
{
    "status": "success",
    "data": {
        "invitation": {
            "id": "invitation-uuid",
            "email": "invitee@example.com",
            "role": "PHARMACIST",
            "status": "ACCEPTED",
            "acceptedAt": "2026-12-12T11:00:00.000Z",
            "acceptedByUserId": "invitee-uuid",
            "...": "other public invitation fields"
        },
        "membership": {
            "id": "membership-uuid",
            "userId": "invitee-uuid",
            "pharmacyId": "pharmacy-uuid",
            "role": "PHARMACIST",
            "status": "ACTIVE",
            "createdAt": "2026-12-12T11:00:00.000Z",
            "updatedAt": "2026-12-12T11:00:00.000Z"
        },
        "pharmacy": {
            "id": "pharmacy-uuid",
            "name": "Alpha Pharmacy",
            "status": "ACTIVE",
            "...": "other pharmacy fields"
        }
    }
}
```

Errors: `400 VALIDATION_ERROR`, `403 EMAIL_NOT_VERIFIED`,
`403 INVITATION_EMAIL_MISMATCH`, `404 INVITATION_NOT_FOUND`,
`409 INVITATION_REVOKED`, `409 INVITATION_EXPIRED`,
`409 INVITATION_ALREADY_ACCEPTED`, `409 PHARMACY_NOT_ACTIVE`,
`409 USER_ALREADY_MEMBER`, `429 RATE_LIMITED`.

## Members

Member routes require authentication and tenant access. Management routes use
the `ADMIN` gate; OWNER passes. The service then applies per-target role rules.

### `GET /pharmacies/current/members`

Bearer auth, tenant, `ADMIN` gate. Returns all memberships, including suspended
ones, ordered by membership creation time ascending.

```json
{
    "status": "success",
    "data": {
        "members": [
            {
                "id": "membership-uuid",
                "userId": "user-uuid",
                "firstName": "Ada",
                "lastName": "Admin",
                "email": "admin.a@smartpharma.dev",
                "role": "ADMIN",
                "status": "ACTIVE",
                "createdAt": "2026-12-12T10:00:00.000Z",
                "updatedAt": "2026-12-12T10:00:00.000Z"
            }
        ]
    }
}
```

Errors: `403 ROLE_FORBIDDEN`, tenant errors.

### `PATCH /pharmacies/current/members/:id/role`

Bearer auth, tenant, `ADMIN` gate. Body:

```json
{
    "role": "PHARMACIST"
}
```

`role` is `ADMIN`, `PHARMACIST`, or `INVENTORY_MANAGER`. `OWNER` is rejected.
A same-role change returns `200` as a no-op. Removing invite capability revokes
the member's pending invitations.

Success `200` with `{ "data": { "member": ... } }`.

Errors: `400 VALIDATION_ERROR`, `404 MEMBER_NOT_FOUND`,
`403 ROLE_FORBIDDEN`, `409 LAST_OWNER_PROTECTED`.

### `POST /pharmacies/current/members/:id/suspend`

Bearer auth, tenant, `ADMIN` gate. Empty strict body. Success `200` with
`{ "data": { "member": ... } }` and `status = SUSPENDED`.

Errors: `404 MEMBER_NOT_FOUND`, `403 ROLE_FORBIDDEN`,
`409 MEMBERSHIP_ALREADY_SUSPENDED`, `409 MEMBERSHIP_NOT_ACTIVE`,
`409 LAST_OWNER_PROTECTED`.

### `POST /pharmacies/current/members/:id/reactivate`

Bearer auth, tenant, `ADMIN` gate. Empty strict body. Success `200` with
`{ "data": { "member": ... } }` and `status = ACTIVE`.

Errors: `404 MEMBER_NOT_FOUND`, `403 ROLE_FORBIDDEN`,
`409 MEMBERSHIP_NOT_SUSPENDED`.

### `DELETE /pharmacies/current/members/:id`

Bearer auth, tenant, `ADMIN` gate. Empty strict body. Hard-deletes the
membership. Success `204`.

Errors: `404 MEMBER_NOT_FOUND`, `403 ROLE_FORBIDDEN`,
`409 LAST_OWNER_PROTECTED`.

### `POST /pharmacies/current/members/leave`

Bearer auth, tenant, any active member. Empty strict body. Hard-deletes the
caller's own membership. The last active owner cannot leave.

Success `204`.

Errors: `404 MEMBER_NOT_FOUND`, `403 MEMBERSHIP_NOT_ACTIVE`,
`409 LAST_OWNER_PROTECTED`.

## Admin

All admin routes require `SUPER_ADMIN`.

### `GET /admin/pharmacies`

Query parameters:

| Name     | Rules                           |
| -------- | ------------------------------- |
| `status` | Optional pharmacy status enum   |
| `q`      | Optional 1–100 character search |
| `page`   | Integer ≥ 1, default 1          |
| `limit`  | Integer 1–100, default 20       |

`q` searches name, slug, and license number with `ILIKE`. Results are ordered by
creation time descending. The query is `.strict()`.

```json
{
    "status": "success",
    "data": {
        "pharmacies": ["..."],
        "pagination": {
            "page": 1,
            "limit": 20,
            "total": 3,
            "totalPages": 1
        }
    }
}
```

Errors: `400 VALIDATION_ERROR`, `403 FORBIDDEN`.

### `POST /admin/pharmacies/:id/approve`

Bearer auth and `SUPER_ADMIN`. Empty strict body. Only a `PENDING` pharmacy can
be approved. Sets `status = ACTIVE`, clears `reviewNote`, and records the
reviewer and timestamp.

Success `200` with `{ "data": { "pharmacy": ... } }`.

Errors: `400 VALIDATION_ERROR`, `403 FORBIDDEN`,
`404 PHARMACY_NOT_FOUND`, `409 PHARMACY_ALREADY_REVIEWED`.

### `POST /admin/pharmacies/:id/reject`

Bearer auth and `SUPER_ADMIN`. Body:

```json
{
    "reason": "License number could not be verified"
}
```

`reason` is trimmed, 5–500 characters, and the body is `.strict()`. Only a
`PENDING` pharmacy can be rejected. Stores `reviewNote = reason`, sets
`status = REJECTED`, and records the reviewer and timestamp.

Success `200` with `{ "data": { "pharmacy": ... } }`.

Errors: `400 VALIDATION_ERROR`, `403 FORBIDDEN`,
`404 PHARMACY_NOT_FOUND`, `409 PHARMACY_ALREADY_REVIEWED`.

## Cross-cutting error codes

| Code                            |  Status | Source                                        |
| ------------------------------- | ------: | --------------------------------------------- |
| `VALIDATION_ERROR`              |     400 | Zod body/query/params validation              |
| `INVALID_JSON`                  |     400 | Malformed JSON body                           |
| `UNAUTHORIZED`                  |     401 | Missing bearer token or unauthenticated user  |
| `TOKEN_EXPIRED`                 |     401 | Access token expired                          |
| `INVALID_TOKEN`                 |     401 | Access token invalid                          |
| `ACCOUNT_UNAVAILABLE`           |     401 | Inactive/missing user in token or Google flow |
| `INVALID_CREDENTIALS`           |     401 | Password login failure                        |
| `INVALID_REFRESH_TOKEN`         |     401 | Refresh token missing/unknown/revoked         |
| `REFRESH_TOKEN_REUSE`           |     401 | Rotated refresh token replayed                |
| `REFRESH_TOKEN_EXPIRED`         |     401 | Refresh token expired                         |
| `EMAIL_NOT_VERIFIED`            |     403 | Verification required                         |
| `FORBIDDEN`                     |     403 | Global role gate                              |
| `ROLE_FORBIDDEN`                |     403 | Pharmacy role gate or per-target rule         |
| `TENANT_REQUIRED`               |     400 | Missing `X-Pharmacy-Id`                       |
| `INVALID_TENANT_HEADER`         |     400 | Non-UUID `X-Pharmacy-Id`                      |
| `TENANT_ACCESS_DENIED`          |     403 | No membership for the tenant                  |
| `MEMBERSHIP_NOT_ACTIVE`         | 403/409 | Tenant gate or member operation               |
| `PHARMACY_NOT_ACTIVE`           | 403/409 | Tenant gate or invitation acceptance          |
| `UNTRUSTED_ORIGIN`              |     403 | Origin not in `CORS_ORIGINS`                  |
| `NOT_FOUND`                     |     404 | Unknown route or missing session              |
| `PHARMACY_NOT_FOUND`            |     404 | Resubmit/admin target missing                 |
| `MEMBER_NOT_FOUND`              |     404 | Member id missing or cross-tenant             |
| `INVITATION_NOT_FOUND`          |     404 | Token/id missing or cross-tenant              |
| `GOOGLE_NOT_LINKED`             |     404 | Unlink with no Google identity                |
| `EMAIL_ALREADY_EXISTS`          |     409 | Registration conflict                         |
| `LICENSE_NUMBER_ALREADY_EXISTS` |     409 | Pharmacy license conflict                     |
| `SLUG_CONFLICT`                 |     409 | Slug attempts exhausted                       |
| `TOO_MANY_PENDING_PHARMACIES`   |     409 | Fourth pending pharmacy                       |
| `PHARMACY_NOT_REJECTED`         |     409 | Resubmit a non-rejected pharmacy              |
| `PHARMACY_ALREADY_REVIEWED`     |     409 | Admin review race                             |
| `GOOGLE_ACCOUNT_CONFLICT`       |     409 | Google identity/email conflict                |
| `GOOGLE_ALREADY_LINKED`         |     409 | Another Google identity already linked        |
| `GOOGLE_EMAIL_MISMATCH`         |     409 | Google email differs from local account       |
| `GOOGLE_ONLY_CREDENTIAL`        |     409 | Cannot unlink the only credential             |
| `USER_ALREADY_MEMBER`           |     409 | Invitation/accept membership conflict         |
| `INVITATION_ALREADY_PENDING`    |     409 | Duplicate live invitation                     |
| `TOO_MANY_PENDING_INVITATIONS`  |     409 | 20 pending invitations reached                |
| `INVITATION_NOT_PENDING`        |     409 | Revoke a non-pending invitation               |
| `INVITATION_EXPIRED`            |     409 | Expired invitation                            |
| `INVITATION_REVOKED`            |     409 | Accept a revoked invitation                   |
| `INVITATION_ALREADY_ACCEPTED`   |     409 | Accept an accepted invitation                 |
| `LAST_OWNER_PROTECTED`          |     409 | Mutation would leave no active owner          |
| `MEMBERSHIP_ALREADY_SUSPENDED`  |     409 | Suspend an already suspended member           |
| `MEMBERSHIP_NOT_SUSPENDED`      |     409 | Reactivate a non-suspended member             |
| `PAYLOAD_TOO_LARGE`             |     413 | Body over 100 KB                              |
| `RATE_LIMITED`                  |     429 | Limiter block                                 |
| `OTP_RESEND_COOLDOWN`           |     429 | OTP resend before cooldown                    |
| `OTP_INVALID`                   |     400 | Wrong/unknown OTP                             |
| `OTP_EXPIRED`                   |     400 | OTP past TTL                                  |
| `OTP_ATTEMPTS_EXCEEDED`         |     400 | OTP attempt limit reached                     |
| `INVALID_CURRENT_PASSWORD`      |     400 | Change-password current password wrong        |
| `GOOGLE_NOT_CONFIGURED`         |     503 | `GOOGLE_CLIENT_ID` unset                      |
| `GOOGLE_TOKEN_INVALID`          |     401 | Google token verification failed              |
| `GOOGLE_EMAIL_NOT_VERIFIED`     |     401 | Google email unverified                       |
| `INTERNAL_ERROR`                |     500 | Unexpected server error                       |

## Related documents

- [Authentication](authentication.md)
- [Authorization](authorization.md)
- [Multi-tenancy](multi-tenancy.md)
- [Pharmacies](pharmacies.md)
- [Invitations and members](invitations-members.md)
- [Security](security.md)
