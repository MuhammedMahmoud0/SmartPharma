# Authorization

SmartPharma has two independent authorization dimensions:

1. **Global role** on `users.global_role`: `USER` or `SUPER_ADMIN`.
2. **Pharmacy membership** on `pharmacy_memberships`: a role and a status,
   unique per `(user_id, pharmacy_id)`.

A third gate is the **pharmacy status**. Tenant routes require an `ACTIVE`
pharmacy and an `ACTIVE` membership. A global role never replaces a
membership.

## Roles and statuses

### Global roles

| Role          | Capability                                                  |
| ------------- | ----------------------------------------------------------- |
| `USER`        | Use normal account, pharmacy, invitation, and member routes |
| `SUPER_ADMIN` | Access the platform admin pharmacy review surface           |

`SUPER_ADMIN` does not implicitly bypass tenant checks. A platform admin who is
not an active member of a pharmacy cannot use that pharmacy's tenant routes.
Platform administration is isolated under `/api/v1/admin/*`.

### Pharmacy roles

| Role                | Rank | Typical capability in the current code                                 |
| ------------------- | ---: | ---------------------------------------------------------------------- |
| `OWNER`             |    4 | Full pharmacy management; subject to last-owner protection             |
| `ADMIN`             |    3 | Manage pharmacy profile and lower-ranked staff                         |
| `PHARMACIST`        |    2 | Tenant read access and self-service leave; no management endpoints yet |
| `INVENTORY_MANAGER` |    1 | Tenant read access and self-service leave; no management endpoints yet |

Ranks are used only for invitation and member-management comparisons. Route
guards use an explicit role list. `requirePharmacyRole("ADMIN")` allows
`OWNER` implicitly because OWNER is the ultimate authority inside a pharmacy;
it does not make ADMIN pass a future PHARMACIST-only check.

### Membership statuses

| Status      | Tenant access | Notes                                                      |
| ----------- | ------------- | ---------------------------------------------------------- |
| `PENDING`   | No            | Schema default; current routes create `ACTIVE` memberships |
| `ACTIVE`    | Yes           | Required by `tenant`                                       |
| `SUSPENDED` | No            | Returns `403 MEMBERSHIP_NOT_ACTIVE`                        |

### Pharmacy statuses

| Status      | Tenant access | Notes                                   |
| ----------- | ------------- | --------------------------------------- |
| `PENDING`   | No            | Initial state after pharmacy creation   |
| `ACTIVE`    | Yes           | Set by `SUPER_ADMIN` approval           |
| `REJECTED`  | No            | Owner can edit and resubmit             |
| `SUSPENDED` | No            | Enum exists; no route currently sets it |

## Middleware gates

| Middleware             | Check                                                                                               | Failure                                                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `authenticate`         | Valid access token and active user                                                                  | `401 UNAUTHORIZED`, `401 TOKEN_EXPIRED`, `401 INVALID_TOKEN`, `401 ACCOUNT_UNAVAILABLE`                                                |
| `requireGlobalRole`    | User's global role is in the supplied list                                                          | `403 FORBIDDEN`                                                                                                                        |
| `requireVerifiedEmail` | `user.isEmailVerified`                                                                              | `403 EMAIL_NOT_VERIFIED`                                                                                                               |
| `tenant`               | `X-Pharmacy-Id` is present and a UUID; membership exists; both membership and pharmacy are `ACTIVE` | `400 TENANT_REQUIRED`, `400 INVALID_TENANT_HEADER`, `403 TENANT_ACCESS_DENIED`, `403 MEMBERSHIP_NOT_ACTIVE`, `403 PHARMACY_NOT_ACTIVE` |
| `requirePharmacyRole`  | Membership role is `OWNER` or in the supplied list                                                  | `403 ROLE_FORBIDDEN`                                                                                                                   |

The route composition matters. `tenant` must run after `authenticate`; the
pharmacy-scoped invitation limiter must run after `tenant` because its key uses
`req.tenant`.

## Capability matrix

The table describes the current routes. "OWNER/ADMIN" means the route guard
allows both; any per-target restrictions are listed separately.

| Capability                                   | OWNER | ADMIN | PHARMACIST | INVENTORY_MANAGER | SUPER_ADMIN |
| -------------------------------------------- | :---: | :---: | :--------: | :---------------: | :---------: |
| `GET /pharmacies/current`                    |  Yes  |  Yes  |    Yes     |        Yes        | Via member  |
| `GET /pharmacies/mine`                       |  Yes  |  Yes  |    Yes     |        Yes        | Yes (self)  |
| `PATCH /pharmacies/current`                  |  Yes  |  Yes  |     No     |        No         | Via member  |
| `GET /pharmacies/current/invitations`        |  Yes  |  Yes  |     No     |        No         | Via member  |
| `POST /pharmacies/current/invitations`       |  Yes  | Yes*  |     No     |        No         | Via member  |
| `DELETE /pharmacies/current/invitations/:id` |  Yes  | Yes*  |     No     |        No         | Via member  |
| `GET /pharmacies/current/members`            |  Yes  |  Yes  |     No     |        No         | Via member  |
| `PATCH .../members/:id/role`                 |  Yes  | Yes*  |     No     |        No         | Via member  |
| `POST .../members/:id/suspend`               |  Yes  | Yes*  |     No     |        No         | Via member  |
| `POST .../members/:id/reactivate`            |  Yes  | Yes*  |     No     |        No         | Via member  |
| `DELETE .../members/:id`                     |  Yes  | Yes*  |     No     |        No         | Via member  |
| `POST .../members/leave`                     |  Yes  |  Yes  |    Yes     |        Yes        | Via member  |
| `POST /pharmacies/:id/resubmit`              |  Yes  |  No   |     No     |        No         |  Via OWNER  |
| `GET/POST /admin/pharmacies*`                |  No   |  No   |     No     |        No         |     Yes     |

Two routes do not use a pharmacy-role gate:

- `POST /pharmacies`: any authenticated user with a verified email becomes
  OWNER of the new pharmacy.
- `POST /invitations/accept`: any authenticated user with a verified email may
  accept an invitation addressed to their own email.

`GET /pharmacies/mine` also only requires authentication; it returns an empty
list for a user with no memberships.

`*` An ADMIN can act only on roles strictly below ADMIN. An ADMIN cannot invite,
revoke, promote, demote, suspend, reactivate, or remove another ADMIN or an
OWNER.

## Role management rules

### Invitations

`canManageRole(actorRole, targetRole)`:

- OWNER: any role except OWNER.
- ADMIN: only roles with a strictly lower rank, so `PHARMACIST` and
  `INVENTORY_MANAGER`.
- `OWNER` invitations are rejected by validation and by a database check.
- `OWNER` cannot be invited at all in the current phase.

An ADMIN can revoke only invitations for roles it could invite. Revoking an
ADMIN invitation as an ADMIN returns `403 ROLE_FORBIDDEN`.

### Member role changes

`canManageMembership(actorRole, targetRole)`:

- OWNER: every role, including another OWNER, subject to last-owner protection.
- ADMIN: only roles strictly below ADMIN.

`canAssignRole(actorRole, newRole)`:

- No one can assign `OWNER`.
- OWNER can assign `ADMIN`, `PHARMACIST`, or `INVENTORY_MANAGER`.
- ADMIN can assign `PHARMACIST` or `INVENTORY_MANAGER`.
- A same-role change returns `200` as a no-op.

When a member loses invite capability (`ADMIN|OWNER` to
`PHARMACIST|INVENTORY_MANAGER`), pending invitations they created in that
pharmacy are revoked in the same transaction. Promotions and same-role no-ops
do not revoke invitations.

### Last-owner protection

Every member mutation locks the pharmacy row first, then re-reads the actor's
membership, then locks the target membership. A mutation that would leave the
pharmacy without another active OWNER is rejected with
`409 LAST_OWNER_PROTECTED`.

Protected operations:

- Demoting the last active OWNER.
- Suspending the last active OWNER.
- Removing the last active OWNER.
- The last active OWNER leaving the pharmacy.

With two active owners, one can be demoted, suspended, removed, or leave. The
remaining owner is then protected. Ownership transfer is not implemented.

### Inviter loses access

Removing, suspending, or leaving a pharmacy revokes every `PENDING` invitation
created by that member for that pharmacy. Demotion does the same when the member
loses invite capability. Each revocation writes
`pharmacy.invitation.revoked` with
`metadata.reason = "inviter_lost_access"`. `revoked_by_user_id` is the acting
user, or `NULL` when the member leaves.

### Tenant access after a change

A suspended member with a still-valid access token receives
`403 MEMBERSHIP_NOT_ACTIVE`. A removed member receives
`403 TENANT_ACCESS_DENIED`. Reactivation restores access. This works because
the tenant middleware reads the membership row on every request instead of
trusting claims in the JWT.

## Admin authorization

`src/modules/admin/admin.routes.ts` applies the gate once for the whole router:

```text
router.use(authenticate)
router.use(requireGlobalRole("SUPER_ADMIN"))
```

Every `/api/v1/admin/*` route therefore requires a `SUPER_ADMIN`. A normal
`USER` receives `403 FORBIDDEN` even if they own a pharmacy.

## Cross-tenant authorization

Tenant repositories filter by both the tenant's pharmacy id and the resource id.
A caller cannot select another pharmacy by changing a body field; tenant
identity comes only from `X-Pharmacy-Id` plus the membership lookup.

- A member id from another pharmacy returns `404 MEMBER_NOT_FOUND`.
- An invitation id from another pharmacy returns `404 INVITATION_NOT_FOUND`.
- A pharmacy the caller does not belong to returns `403 TENANT_ACCESS_DENIED`
  when used as the tenant header.
- The tenant header is required even for a pharmacy the caller owns if the
  membership is not active.

`SUPER_ADMIN` is not exempt. Platform admins use `/admin/*`.

## Related documents

- [Authentication](authentication.md)
- [Multi-tenancy](multi-tenancy.md)
- [Invitations and members](invitations-members.md)
- [Security](security.md)
- [Known limitations](known-limitations.md)
