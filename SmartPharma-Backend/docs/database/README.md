# Database

SmartPharma uses PostgreSQL 17 with Drizzle ORM. The schema is split by table
under `src/db/schema/`, with relation declarations under `src/db/relations/`.
`src/db/index.ts` creates one `pg.Pool` and a Drizzle client that receives both
schema and relations.

## Tables

| Table                  | Purpose                                                                      |
| ---------------------- | ---------------------------------------------------------------------------- |
| `users`                | Global identities, password hash, global role, verification and active flags |
| `pharmacies`           | Tenant records, onboarding status, review fields, unique slug and license    |
| `pharmacy_memberships` | User-to-pharmacy membership, role, status, unique per pair                   |
| `pharmacy_invitations` | Email invitations, hashed single-use token, lifecycle status                 |
| `refresh_tokens`       | Hashed opaque refresh sessions, rotation links, device metadata              |
| `otp_codes`            | Hashed email-verification and password-reset codes                           |
| `oauth_accounts`       | External identity links; currently Google only                               |
| `audit_logs`           | Security-relevant events with actor, pharmacy, metadata, request metadata    |

## Enums

| Enum                | Values                                                 |
| ------------------- | ------------------------------------------------------ |
| `global_role`       | `USER`, `SUPER_ADMIN`                                  |
| `pharmacy_status`   | `PENDING`, `ACTIVE`, `REJECTED`, `SUSPENDED`           |
| `pharmacy_role`     | `OWNER`, `ADMIN`, `PHARMACIST`, `INVENTORY_MANAGER`    |
| `membership_status` | `PENDING`, `ACTIVE`, `SUSPENDED`                       |
| `otp_purpose`       | `EMAIL_VERIFICATION`, `PASSWORD_RESET`, `EMAIL_CHANGE` |
| `oauth_provider`    | `GOOGLE`                                               |
| `invitation_status` | `PENDING`, `ACCEPTED`, `REVOKED`, `EXPIRED`            |

`EMAIL_CHANGE` is reserved; no route currently uses it. `SUSPENDED` pharmacy
status is not set by any route. `PENDING` membership status is the schema
default but current routes create `ACTIVE` memberships.

## Relationships

```mermaid
erDiagram
    users ||--o{ pharmacy_memberships : has
    pharmacies ||--o{ pharmacy_memberships : has
    pharmacies ||--o{ pharmacy_invitations : sends
    users ||--o{ pharmacy_invitations : invited_by
    users ||--o{ refresh_tokens : owns
    users ||--o{ otp_codes : owns
    users ||--o{ oauth_accounts : owns
    users ||--o{ audit_logs : acts
    pharmacies ||--o{ audit_logs : scopes
```

`refresh_tokens.replaced_by_token_id` is a self-reference to the next token in
a rotation chain.

## Constraints and indexes

### `users`

- Primary key `id` (`uuid`, `gen_random_uuid()`).
- Unique `email`.
- `password_hash` is nullable; `NULL` means a Google-only account.
- `global_role` defaults to `USER`; `is_email_verified` and `is_active` default
  to `false` and `true`.

Email uniqueness is case-sensitive at the database level. Application writes
normalize email to lowercase.

### `pharmacies`

- Primary key `id`.
- Unique `slug` and `license_number`.
- `status` defaults to `PENDING`.
- `reviewed_by_user_id` references `users.id` with `ON DELETE SET NULL`.
- Review fields: `review_note`, `reviewed_at`, `reviewed_by_user_id`.

### `pharmacy_memberships`

- Primary key `id`.
- `user_id` → `users.id`, `ON DELETE CASCADE`.
- `pharmacy_id` → `pharmacies.id`, `ON DELETE CASCADE`.
- Unique `(user_id, pharmacy_id)`.
- Indexes on `user_id` and `pharmacy_id`.
- `role` and `status` are required enums; status defaults to `PENDING`.

Membership removal is a hard delete. Future domain tables must reference
`users.id` (with `ON DELETE SET NULL` where the row must survive), not a
membership id.

### `pharmacy_invitations`

- Primary key `id`.
- `pharmacy_id` → `pharmacies.id`, `ON DELETE CASCADE`.
- `invited_by_user_id`, `accepted_by_user_id`, `revoked_by_user_id` →
  `users.id`, `ON DELETE SET NULL`.
- Checks:
    - `email = lower(email)`.
    - `role <> 'OWNER'`.
- Unique `token_hash`.
- Partial unique `(pharmacy_id, email) WHERE status = 'PENDING'`.
- Indexes: `(pharmacy_id, status, created_at)`, `email`,
  `invited_by_user_id`.

### `refresh_tokens`

- Primary key `id`.
- `user_id` → `users.id`, `ON DELETE CASCADE`.
- Unique `token_hash`.
- Index on `user_id`.
- `replaced_by_token_id` self-reference with `ON DELETE SET NULL`.
- Device metadata: `user_agent`, `ip_address`, `last_used_at`.
- `expires_at`, `revoked_at`, `created_at`.

### `otp_codes`

- Primary key `id`.
- `user_id` → `users.id`, `ON DELETE CASCADE`.
- Index on `(user_id, purpose)`.
- Partial unique `(user_id, purpose) WHERE consumed_at IS NULL`.
- `attempts` defaults to 0; `consumed_at` exists but the current service deletes
  rows on success and never sets it.
- `code_hash` stores an HMAC-SHA256 digest, not plaintext.

### `oauth_accounts`

- Primary key `id`.
- `user_id` → `users.id`, `ON DELETE CASCADE`.
- Unique `(provider, provider_account_id)` and `(user_id, provider)`.
- Only `GOOGLE` is allowed by the enum.

### `audit_logs`

- Primary key `id`.
- `actor_user_id` → `users.id`, `ON DELETE SET NULL`.
- `pharmacy_id` → `pharmacies.id`, `ON DELETE SET NULL`.
- `entity_type`, `entity_id`, `metadata` (`jsonb`), `ip_address`, `user_agent`.
- Indexes: `(actor_user_id, created_at)`, `(pharmacy_id, created_at)`,
  `action`.
- `entity_id` has no foreign key, so audit rows survive hard deletes.

## Migrations

Migration files live in `src/db/migrations/`:

| File                            | Contents                                                                  |
| ------------------------------- | ------------------------------------------------------------------------- |
| `0000_clear_jetstream.sql`      | Initial enums, users, pharmacies, memberships, refresh tokens             |
| `0001_open_hitman.sql`          | OAuth/OTP/audit tables, nullable password, review columns, token metadata |
| `0002_pharmacy_invitations.sql` | Invitation enum, table, checks, indexes, foreign keys                     |

`meta/_journal.json` tracks the applied entries. Do not hand-edit migrations.
Generate a new migration after changing schema or relations:

```bash
pnpm db:generate
# inspect the generated SQL
pnpm db:migrate
```

`pnpm db:push` also exists, but it skips migration history. Avoid it when
migration history matters.

To migrate the test database:

```bash
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/smartpharma_test" \
    pnpm db:migrate
```

`0002_pharmacy_invitations.sql` has been applied to both `smartpharma` and
`smartpharma_test`. Always verify the target database's migration state before
relying on a column or table.

## Seed data

`pnpm db:seed` refuses to run with `NODE_ENV=production` and inserts:

- `super.admin@smartpharma.dev` (`SUPER_ADMIN`).
- `owner.a@smartpharma.dev` (OWNER of Alpha).
- `admin.a@smartpharma.dev` (ADMIN of Alpha).
- `pharmacist.a@smartpharma.dev` (PHARMACIST of Alpha; SUSPENDED in Beta).
- `inventory.a@smartpharma.dev` (INVENTORY_MANAGER of Alpha).
- `owner.b@smartpharma.dev` (OWNER of Beta).
- `pending.owner@smartpharma.dev` (OWNER of Gamma).
- `inactive.user@smartpharma.dev` (inactive).
- `unverified.user@smartpharma.dev` (unverified).

Pharmacies:

- Alpha: `ACTIVE`, UUID `11111111-1111-4111-8111-111111111111`.
- Beta: `ACTIVE`, UUID `22222222-2222-4222-8222-222222222222`.
- Gamma: `PENDING`, UUID `33333333-3333-4333-8333-333333333333`.

The development password is `Dev123456!` and is intentionally recorded in the
seed script and `http-client.env.json`. It must never be used outside local
development.

## DBML

`src/scripts/generate-dbml.ts` uses `drizzle-dbml-generator` and writes
`docs/database/schema.dbml`:

```bash
pnpm docs:db
```

The script runs from the schema definitions and does not need a database
connection. Do not edit `schema.dbml` by hand.

The generator does not represent every PostgreSQL detail. In particular, the
generated DBML currently omits:

- The `pharmacy_invitations` check constraints
  (`email = lower(email)`, `role <> 'OWNER'`).
- The `WHERE` predicate on the partial unique indexes
  (`pharmacy_invitations_pending_email_uq` and `otp_codes_active_uq`).

The SQL migrations and Drizzle schema are the source of truth. The DBML is a
convenient table-and-column snapshot.

## Transactions and locking

The database is the coordination point for:

- Refresh-token rotation (`FOR UPDATE` on the token row).
- Pharmacy creation (`FOR UPDATE` on the user row, pending cap).
- Resubmission (`FOR UPDATE` on the user row, conditional update).
- Admin approval/rejection (conditional update on `PENDING`).
- Invitation acceptance (`FOR UPDATE` on the invitation row).
- Member mutations (`FOR UPDATE` on the pharmacy, actor, and target rows).

There are no background jobs for cleanup. Expired refresh tokens and OTP rows
remain until a future cleanup process. Invitations are lazily marked `EXPIRED`
when list/create/revoke/accept encounters an overdue pending row.

## Related documents

- [Architecture](../architecture.md)
- [Multi-tenancy](../multi-tenancy.md)
- [Pharmacies](../pharmacies.md)
- [Invitations and members](../invitations-members.md)
- [Known limitations](../known-limitations.md)
