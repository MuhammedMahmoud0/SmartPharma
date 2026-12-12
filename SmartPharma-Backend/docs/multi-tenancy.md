# Multi-tenancy

## Tenant model

The tenant is a pharmacy. Users are global identities and can belong to more
than one pharmacy. The join table is `pharmacy_memberships`, unique on
`(user_id, pharmacy_id)`, with a pharmacy role and a membership status.

```text
users ──< pharmacy_memberships >── pharmacies
  │                                  │
  ├──< refresh_tokens               ├──< pharmacy_invitations
  ├──< otp_codes                    └──< audit_logs
  ├──< oauth_accounts
  └──< audit_logs
```

There is one shared `users` table. Email is globally unique. The same user can
be an OWNER in one pharmacy and a PHARMACIST in another.

## Tenant header

All tenant-scoped routes require:

```http
X-Pharmacy-Id: 11111111-1111-4111-8111-111111111111
```

The value is a UUID, not a slug. Slugs are user-visible but not used for
authorization; UUIDs are the stable tenant identifier.

`GET /api/v1/auth/me` returns each membership's `pharmacyId`, `name`, `slug`,
`pharmacyStatus`, `role`, and `membershipStatus`. The client uses that list to
build a pharmacy switcher, then sends the chosen UUID in the header. There is no
tenant token exchange.

## Resolution

```mermaid
flowchart TD
    A["Bearer access token"] --> B["authenticate"]
    B --> C["X-Pharmacy-Id UUID"]
    C --> D{"Header present and valid?"}
    D -- "No" --> E["400 TENANT_REQUIRED / INVALID_TENANT_HEADER"]
    D -- "Yes" --> F["Query membership + pharmacy for user"]
    F --> G{"Membership exists?"}
    G -- "No" --> H["403 TENANT_ACCESS_DENIED"]
    G -- "Yes" --> I{"Membership ACTIVE?"}
    I -- "No" --> J["403 MEMBERSHIP_NOT_ACTIVE"]
    I -- "Yes" --> K{"Pharmacy ACTIVE?"}
    K -- "No" --> L["403 PHARMACY_NOT_ACTIVE"]
    K -- "Yes" --> M["req.tenant = pharmacy + membership"]
```

The middleware is `src/middlewares/tenant.middleware.ts`:

1. `getAuthUser(req)` ensures `authenticate` already ran.
2. Read `x-pharmacy-id`.
3. Missing header → `400 TENANT_REQUIRED` with a field detail.
4. Invalid UUID → `400 INVALID_TENANT_HEADER`.
5. Join `pharmacy_memberships` and `pharmacies` on the user id and pharmacy id.
6. No membership → `403 TENANT_ACCESS_DENIED`. The API deliberately does not
   return 404 here, to avoid confirming whether a pharmacy exists.
7. Membership not `ACTIVE` → `403 MEMBERSHIP_NOT_ACTIVE`.
8. Pharmacy not `ACTIVE` → `403 PHARMACY_NOT_ACTIVE`.
9. Attach `req.tenant`:

```ts
interface TenantContext {
    pharmacy: Pharmacy;
    membership: PharmacyMembership;
}
```

`requirePharmacyRole(...roles)` then checks `req.tenant.membership.role`.
`OWNER` always passes; other roles must be explicitly listed. Failure is
`403 ROLE_FORBIDDEN`.

## Tenant-scoped routes

| Route group                              | Tenant header | Role gate         |
| ---------------------------------------- | :-----------: | ----------------- |
| `GET /pharmacies/current`                |      Yes      | Any active member |
| `PATCH /pharmacies/current`              |      Yes      | OWNER or ADMIN    |
| `/pharmacies/current/invitations*`       |      Yes      | OWNER or ADMIN    |
| `/pharmacies/current/members*`           |      Yes      | OWNER or ADMIN*   |
| `POST /pharmacies/current/members/leave` |      Yes      | Any active member |

`*` The member routes use the ADMIN gate, then apply per-target role rules. An
ADMIN cannot manage another ADMIN or an OWNER.

Routes that are not tenant-scoped:

- `/auth/*` — identity and sessions.
- `/pharmacies` — create a new pharmacy; no existing tenant.
- `/pharmacies/mine` — list all memberships; no tenant header.
- `/pharmacies/:id/resubmit` — uses an active OWNER membership lookup, not the
  tenant middleware.
- `/invitations/accept` — uses the invitation token and the authenticated
  user's email.
- `/admin/*` — platform administration.

## Resource scoping

Tenant repositories filter by both the tenant and the resource id. Examples:

```ts
where(
    and(
        eq(pharmacyMemberships.id, membershipId),
        eq(pharmacyMemberships.pharmacyId, pharmacyId)
    )
);
```

```ts
where(
    and(
        eq(pharmacyInvitations.id, invitationId),
        eq(pharmacyInvitations.pharmacyId, pharmacyId)
    )
);
```

Consequences:

- A member id from another pharmacy is `404 MEMBER_NOT_FOUND`.
- An invitation id from another pharmacy is `404 INVITATION_NOT_FOUND`.
- A caller cannot move a resource between pharmacies by editing a body.
- Client-supplied `pharmacyId` in a body is not trusted; tenant identity comes
  from the header plus membership lookup.

## Tenant lifecycle

### Pharmacy creation

Any authenticated, verified user can create a pharmacy. The transaction inserts:

- `pharmacies.status = PENDING`.
- `pharmacy_memberships` for the creator with `role = OWNER`,
  `status = ACTIVE`.
- A `pharmacy.created` audit row.

The pharmacy status, not the owner membership, is the gate while the pharmacy is
pending. The owner can see it in `/pharmacies/mine` but cannot pass `tenant`
until approval.

### Approval and rejection

`SUPER_ADMIN` review changes `PENDING` to `ACTIVE` or `REJECTED`. Approval makes
the pharmacy usable by active members. Rejection stores a review note; the owner
can edit and resubmit, which clears the review fields and returns the pharmacy
to `PENDING`.

### Membership creation

In the current code, memberships are created as `ACTIVE` in two places:

- Pharmacy creation (OWNER).
- Invitation acceptance (the invited role).

The schema default `PENDING` is not used by a route. There is no route to invite
a pending membership without acceptance.

### Membership changes

- Role change: `PATCH /pharmacies/current/members/:id/role`.
- Suspend: `POST .../:id/suspend`.
- Reactivate: `POST .../:id/reactivate`.
- Remove: `DELETE .../:id` (hard delete).
- Leave: `POST .../members/leave` (hard delete of the caller's membership).

Suspended and removed members fail the next tenant request even with a valid
access token.

### Pharmacy suspension

`pharmacy_status` includes `SUSPENDED` and tenant middleware rejects it, but no
route currently sets it. This is a future operational capability.

## Isolation guarantees and limits

Guaranteed by the current implementation:

- Every tenant route requires an active membership and active pharmacy.
- Tenant repositories scope writes and reads by `pharmacyId`.
- Cross-tenant member and invitation ids return 404.
- Access tokens do not contain tenant ids, so a token cannot grant access to a
  pharmacy the user has left.
- Invitation acceptance checks the invitation email against the authenticated
  user's normalized email.
- Audit rows carry the acting user and pharmacy where applicable.
- Concurrent member mutations lock the pharmacy row and re-read the actor.
- Concurrent invitation accepts lock the invitation row.

Not provided:

- PostgreSQL Row Level Security.
- Database roles that prevent an application bug from crossing tenants.
- A separate schema or database per pharmacy.
- Cross-tenant reporting or platform-wide data access outside the admin review
  queries.

These are recorded in [known-limitations.md](known-limitations.md).

## Tests that exercise tenancy

- `tests/pharmacies.test.ts`: pending pharmacy blocked from tenant access,
  `/mine` isolation, non-member update denial, cross-pharmacy resubmit denial.
- `tests/invitations.test.ts`: invitations scoped to the current pharmacy,
  cross-pharmacy revoke 404, email mismatch, inactive pharmacy.
- `tests/members.test.ts`: cross-pharmacy member id 404, member list isolation,
  suspended/removed member access denial, last-owner protection.

## Related documents

- [Authorization](authorization.md)
- [Pharmacies](pharmacies.md)
- [Invitations and members](invitations-members.md)
- [Security](security.md)
