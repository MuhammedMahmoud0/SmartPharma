# Invitations and Members

## Overview

Invitations add a user to a pharmacy by email. Members are the resulting
`pharmacy_memberships` rows. The current implementation supports:

- Creating, listing, revoking, and accepting invitations.
- Listing members.
- Changing a member's role.
- Suspending, reactivating, removing, and leaving a pharmacy.

There is no ownership transfer, invitation resend, pagination, or search.

## Invitation lifecycle

```text
(no invitation)
    │ POST /pharmacies/current/invitations
    ▼
PENDING ── accept ──► ACCEPTED
    │
    ├── revoke ─────► REVOKED
    └── expiry ─────► EXPIRED
```

| Status     | Meaning                                                           |
| ---------- | ----------------------------------------------------------------- |
| `PENDING`  | Live invitation; can be accepted or revoked                       |
| `ACCEPTED` | Used once; cannot be reused                                       |
| `REVOKED`  | Explicitly revoked by an admin or because the inviter lost access |
| `EXPIRED`  | Past `expires_at`; lazily marked by list/create/revoke/accept     |

### Token model

- Raw token: `inv_<base64url>` from 32 random bytes.
- Stored: SHA-256 hex hash in `pharmacy_invitations.token_hash`.
- Delivery: email link only,
  `${APP_URL}/invitations/accept#token=<token>`.
- The API never returns the raw token or hash.
- The accept endpoint takes `{ "token": "..." }` in the body, never a URL path.
- The token is single-use.
- The frontend must preserve the fragment token across login/register
  redirects.

### Create an invitation

`POST /api/v1/pharmacies/current/invitations`

Chain: `authenticate → tenant → requirePharmacyRole("ADMIN") → validate →
user limiter (10/hour) → pharmacy limiter (30/hour)`.

Request:

```json
{
    "email": "invitee@example.com",
    "role": "PHARMACIST"
}
```

Rules:

- The actor must be OWNER or ADMIN.
- `role` must be `ADMIN`, `PHARMACIST`, or `INVENTORY_MANAGER`. `OWNER` fails
  validation with `400 VALIDATION_ERROR`; a database check also rejects it.
- OWNER can invite any non-OWNER role. ADMIN can invite only roles strictly
  below ADMIN (`PHARMACIST`, `INVENTORY_MANAGER`).
- Email is trimmed and lowercased.
- Overdue `PENDING` invitations for the pharmacy are marked `EXPIRED` first.
- Any existing membership for that email, in any status, returns
  `409 USER_ALREADY_MEMBER`.
- A live pending invitation for the same email returns
  `409 INVITATION_ALREADY_PENDING`.
- When 20 live pending invitations already exist for the pharmacy, creating
  another returns `409 TOO_MANY_PENDING_INVITATIONS`.
- The invitation is inserted with `status = PENDING`, `expires_at = now +
INVITATION_TTL_DAYS`, and the inviter id.
- `pharmacy.invitation.created` is audited.

The email is sent after the transaction commits. If delivery fails, the
invitation stays `PENDING`, the response is still `201`, and `emailSent` is
`false`. The raw token is lost with the failed email; revoke and recreate the
invitation.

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

### List invitations

`GET /api/v1/pharmacies/current/invitations`

Chain: `authenticate → tenant → requirePharmacyRole("ADMIN") → validate`.

- Marks overdue pending rows `EXPIRED`.
- Returns only `PENDING` invitations for the current pharmacy, newest first.
- Returns the same public invitation shape without token or hash.

```json
{
    "status": "success",
    "data": {
        "invitations": ["..."]
    }
}
```

### Revoke an invitation

`DELETE /api/v1/pharmacies/current/invitations/:id`

Chain: `authenticate → tenant → requirePharmacyRole("ADMIN") → validate`.

- The invitation is looked up by `(id, pharmacyId)` with `FOR UPDATE`.
- Cross-pharmacy or unknown id → `404 INVITATION_NOT_FOUND`.
- The actor must be able to manage the invitation's role. ADMIN cannot revoke
  an ADMIN invitation; OWNER can revoke any non-OWNER invitation.
- An overdue pending invitation is marked `EXPIRED` and returns
  `409 INVITATION_EXPIRED`.
- Any non-pending status returns `409 INVITATION_NOT_PENDING`.
- Success sets `status = REVOKED`, `revokedAt`, `revokedByUserId`, and writes
  `pharmacy.invitation.revoked`.
- Returns `200` with `{ invitation }`.

### Accept an invitation

`POST /api/v1/invitations/accept`

Chain: `authenticate → requireVerifiedEmail → validate → user limiter
(10/hour)`.

Request:

```json
{
    "token": "inv_..."
}
```

The invitation is looked up by token hash with `FOR UPDATE`. The checks run in
this order:

1. Unknown token → `404 INVITATION_NOT_FOUND`.
2. `REVOKED` → `409 INVITATION_REVOKED`.
3. `EXPIRED` → `409 INVITATION_EXPIRED`.
4. `ACCEPTED` → `409 INVITATION_ALREADY_ACCEPTED`.
5. `expires_at` in the past → mark `EXPIRED` and return
   `409 INVITATION_EXPIRED`.
6. Pharmacy missing → `404 INVITATION_NOT_FOUND`; pharmacy not `ACTIVE` →
   `409 PHARMACY_NOT_ACTIVE`.
7. Invitation email does not equal the authenticated user's normalized email →
   `403 INVITATION_EMAIL_MISMATCH`.
8. An existing membership for that email, in any status →
   `409 USER_ALREADY_MEMBER`.
9. Insert an `ACTIVE` membership with the invitation role; mark the invitation
   `ACCEPTED` with `acceptedAt` and `acceptedByUserId`; write
   `pharmacy.invitation.accepted`.

Concurrent accepts of the same token produce one `200` and one `409`.

Response `200`:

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

The invitee must already have an account and a verified email. There is no
auto-registration from an invitation.

## Member management

All member routes require authentication and tenant access.

| Method   | Path                                         | Success           | Role gate         |
| -------- | -------------------------------------------- | ----------------- | ----------------- |
| `GET`    | `/pharmacies/current/members`                | `200 { members }` | OWNER/ADMIN       |
| `PATCH`  | `/pharmacies/current/members/:id/role`       | `200 { member }`  | OWNER/ADMIN       |
| `POST`   | `/pharmacies/current/members/:id/suspend`    | `200 { member }`  | OWNER/ADMIN       |
| `POST`   | `/pharmacies/current/members/:id/reactivate` | `200 { member }`  | OWNER/ADMIN       |
| `DELETE` | `/pharmacies/current/members/:id`            | `204`             | OWNER/ADMIN       |
| `POST`   | `/pharmacies/current/members/leave`          | `204`             | Any active member |

### List members

`GET /api/v1/pharmacies/current/members` returns all memberships in the current
pharmacy, including suspended members, ordered by membership creation time
ascending. There is no pagination.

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

### Change a role

`PATCH /api/v1/pharmacies/current/members/:id/role`

Body:

```json
{
    "role": "PHARMACIST"
}
```

- `role` must be `ADMIN`, `PHARMACIST`, or `INVENTORY_MANAGER`. `OWNER` and
  unknown fields return `400 VALIDATION_ERROR`.
- OWNER can manage every role, including another OWNER.
- ADMIN can manage only roles strictly below ADMIN.
- No one can assign `OWNER`.
- A same-role change returns `200` as a no-op and does not revoke invitations.
- Demoting the last active OWNER returns `409 LAST_OWNER_PROTECTED`.
- If the member loses invite capability (`ADMIN|OWNER` to
  `PHARMACIST|INVENTORY_MANAGER`), their pending invitations in this pharmacy
  are revoked.
- Writes `membership.role_changed`.

### Suspend a member

`POST /api/v1/pharmacies/current/members/:id/suspend`

- Only an `ACTIVE` membership can be suspended. Already suspended →
  `409 MEMBERSHIP_ALREADY_SUSPENDED`; other non-active statuses →
  `409 MEMBERSHIP_NOT_ACTIVE`.
- The actor must be able to manage the target role.
- The last active OWNER cannot be suspended →
  `409 LAST_OWNER_PROTECTED`.
- Sets `status = SUSPENDED`, revokes pending invitations created by the member,
  and writes `membership.suspended`.
- A suspended member immediately fails tenant access with
  `403 MEMBERSHIP_NOT_ACTIVE`, even with a valid access token.

### Reactivate a member

`POST /api/v1/pharmacies/current/members/:id/reactivate`

- Only a `SUSPENDED` membership can be reactivated; other statuses return
  `409 MEMBERSHIP_NOT_SUSPENDED`.
- Sets `status = ACTIVE` and writes `membership.reactivated`.
- Pending invitations revoked at suspension time are not restored.

### Remove a member

`DELETE /api/v1/pharmacies/current/members/:id`

- The target membership is hard-deleted.
- The actor must be able to manage the target role.
- The last active OWNER cannot be removed → `409 LAST_OWNER_PROTECTED`.
- Pending invitations created by the member are revoked.
- Writes `membership.removed` before the delete, keeping the target user id and
  email in metadata.
- Returns `204`.
- A removed user can be invited again and rejoin with a new token.

### Leave a pharmacy

`POST /api/v1/pharmacies/current/members/leave`

- Any active member can leave their own membership.
- The tenant middleware already requires an active membership and active
  pharmacy; the service re-checks the membership with `FOR UPDATE`.
- The last active OWNER cannot leave → `409 LAST_OWNER_PROTECTED`.
- Pending invitations created by the departing member are revoked with
  `revokedByUserId = NULL`.
- Writes `membership.left`, hard-deletes the membership, and returns `204`.
- A removed member receives `403 TENANT_ACCESS_DENIED` on the next tenant
  request.

### Last-owner protection

Every member mutation:

1. Locks the pharmacy row with `SELECT ... FOR UPDATE` and requires it to be
   `ACTIVE`.
2. Re-reads the actor's membership after the lock and requires `ACTIVE`.
3. Locks the target membership by `(id, pharmacyId)`.
4. Applies the role-management rule.
5. If the target is an active OWNER, counts other active OWNERs. Zero means
   `409 LAST_OWNER_PROTECTED`.

With two active owners, one can be demoted, suspended, removed, or leave; the
remaining owner is then protected. Ownership transfer is not implemented.

### Inviter lost access

Remove, suspend, and leave revoke every `PENDING` invitation created by the
member in that pharmacy in the same transaction. Demotion does the same only
when invite capability is lost. Each revocation writes
`pharmacy.invitation.revoked` with
`metadata.reason = "inviter_lost_access"`. Invitations created by other members
are unaffected; their old tokens continue to work until expiry.

## Error summary

| Code                           | Status | Meaning                                        |
| ------------------------------ | -----: | ---------------------------------------------- |
| `VALIDATION_ERROR`             |    400 | Invalid body/params, including `role: "OWNER"` |
| `ROLE_FORBIDDEN`               |    403 | Actor cannot manage the target role            |
| `INVITATION_EMAIL_MISMATCH`    |    403 | Token belongs to another email                 |
| `INVITATION_NOT_FOUND`         |    404 | Unknown token or cross-pharmacy invitation id  |
| `MEMBER_NOT_FOUND`             |    404 | Unknown or cross-pharmacy member id            |
| `USER_ALREADY_MEMBER`          |    409 | Email already has any membership               |
| `INVITATION_ALREADY_PENDING`   |    409 | Live invitation already exists for the email   |
| `TOO_MANY_PENDING_INVITATIONS` |    409 | 20 pending invitations reached                 |
| `INVITATION_NOT_PENDING`       |    409 | Revoke a non-pending invitation                |
| `INVITATION_EXPIRED`           |    409 | Invitation is overdue                          |
| `INVITATION_REVOKED`           |    409 | Accept a revoked invitation                    |
| `INVITATION_ALREADY_ACCEPTED`  |    409 | Accept an already accepted invitation          |
| `PHARMACY_NOT_ACTIVE`          |    409 | Accept an invitation for an inactive pharmacy  |
| `LAST_OWNER_PROTECTED`         |    409 | Mutation would leave no active owner           |
| `MEMBERSHIP_ALREADY_SUSPENDED` |    409 | Suspend an already suspended member            |
| `MEMBERSHIP_NOT_ACTIVE`        |    409 | Suspend a non-active member                    |
| `MEMBERSHIP_NOT_SUSPENDED`     |    409 | Reactivate a non-suspended member              |
| `RATE_LIMITED`                 |    429 | Invitation create/accept limiter               |

## Audit events

- `pharmacy.invitation.created`
- `pharmacy.invitation.revoked`
- `pharmacy.invitation.accepted`
- `membership.role_changed`
- `membership.suspended`
- `membership.reactivated`
- `membership.removed`
- `membership.left`

The invitation token and hash never appear in audit metadata. Member removal
audits keep `targetUserId` and `targetEmail` in metadata because the membership
row is hard-deleted and the audit's `entity_id` has no foreign key.

## Tests

- `tests/invitations.test.ts` (32 tests): create/list/revoke/accept, role
  restrictions, existing membership in any status, duplicate pending, cap,
  lazy expiry, mail failure, cross-pharmacy 404, concurrency, schema checks,
  rate limits, token handling.
- `tests/members.test.ts` (31 tests): listing, role changes, same-role no-op,
  suspend/reactivate, remove, leave, last-owner protection for every mutation,
  tenant enforcement after changes, audit durability, re-invite, inviter
  revocation.
- `tests/logger-redaction.test.ts` proves invitation tokens are redacted.

## Related documents

- [Authorization](authorization.md)
- [Multi-tenancy](multi-tenancy.md)
- [API reference](api-reference.md)
- [Database](database/README.md)
