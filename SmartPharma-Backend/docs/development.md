# Development

## Prerequisites

- Node.js 26.
- pnpm 11.5.2 (the `devEngines` field pins `^11.5.2`).
- Docker with Compose, or local PostgreSQL 17 and Redis 7.
- `openssl` for generating local secrets.
- Neovim with Kulala, or another `.http` client, only for the manual
  `rest-client/` collections.

## First-time setup

```bash
pnpm install
cp .env.example .env
```

Generate two independent secrets and put them in `.env`:

```bash
openssl rand -base64 48
openssl rand -base64 48
```

Use the first for `ACCESS_TOKEN_SECRET` and the second for `OTP_HMAC_SECRET`.
Do not reuse them. The non-production fallbacks in `src/config/env.ts` exist only
so the API can boot without a complete `.env`; replace them before sharing an
environment.

Start PostgreSQL and Redis:

```bash
docker compose up -d postgres redis
```

The Compose file creates:

- PostgreSQL 17 on `localhost:5432`, user/password `postgres`/`postgres`,
  database `smartpharma`.
- Redis 7 on `localhost:6379`, with append-only persistence.

The database credentials and container names are development-only. Do not copy
them to production.

Create the test database once:

```bash
docker exec -it SmartPharma-postgres createdb -U postgres smartpharma_test
```

If the database already exists, the command reports that and exits; that is
fine.

Apply migrations to the development database:

```bash
pnpm db:migrate
```

Apply them to the test database:

```bash
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/smartpharma_test" \
    pnpm db:migrate
```

Seed development fixtures:

```bash
pnpm db:seed
```

The seed script refuses to run when `NODE_ENV=production`.

Run the API:

```bash
pnpm dev
```

The server listens on `PORT` (default `4000`). The versioned base is
`http://localhost:4000/api/v1`; health is
`http://localhost:4000/api/health`.

## Environment notes

`src/config/env.ts` imports `dotenv/config`, validates the environment with Zod,
and exits on failure. The full variable table is in the repository
[README](../README.md#environment-variables). The operational details worth
repeating:

- `DATABASE_URL` is required and must start with `postgresql://`.
- `ACCESS_TOKEN_SECRET` and `OTP_HMAC_SECRET` must be at least 32 characters.
- `COOKIE_SECURE` defaults to `true` in production and `false` otherwise. Plain
  local HTTP needs `false`.
- `REQUIRE_EMAIL_VERIFICATION` defaults to `false` in code, but `.env.example`
  sets `true`. Pharmacy creation and invitation acceptance always require a
  verified email.
- `MAIL_DRIVER=console` prints mail to the Pino log and is rejected in
  production. Use `MAIL_DRIVER=smtp` with `SMTP_HOST` for real delivery.
- `RATE_LIMIT_ENABLED` defaults to `true`. Production requires `REDIS_URL`
  when it is enabled.
- `CORS_ORIGINS` is a comma-separated allowlist. Development defaults to the two
  Vite origins when unset; production requires at least one.
- `TRUST_PROXY` must match the number of reverse proxies in front of the API.
  Leave it `0` locally.
- `GOOGLE_CLIENT_ID` is optional. Without it, Google routes return
  `503 GOOGLE_NOT_CONFIGURED`.
- `INVITATION_TTL_DAYS` defaults to 7.

## Seed fixtures

All fixture users use the development password `Dev123456!`. This password is
intentionally present in `src/db/seed.ts` and `http-client.env.json`; never use
it outside local development.

| Email                             | Global role   | Membership                                    |
| --------------------------------- | ------------- | --------------------------------------------- |
| `super.admin@smartpharma.dev`     | `SUPER_ADMIN` | None                                          |
| `owner.a@smartpharma.dev`         | `USER`        | Alpha OWNER                                   |
| `admin.a@smartpharma.dev`         | `USER`        | Alpha ADMIN                                   |
| `pharmacist.a@smartpharma.dev`    | `USER`        | Alpha PHARMACIST; Beta PHARMACIST (SUSPENDED) |
| `inventory.a@smartpharma.dev`     | `USER`        | Alpha INVENTORY_MANAGER                       |
| `owner.b@smartpharma.dev`         | `USER`        | Beta OWNER                                    |
| `pending.owner@smartpharma.dev`   | `USER`        | Gamma OWNER                                   |
| `inactive.user@smartpharma.dev`   | `USER`        | Alpha PHARMACIST; account inactive            |
| `unverified.user@smartpharma.dev` | `USER`        | None; email unverified                        |

| Pharmacy | Status    | UUID                                   |
| -------- | --------- | -------------------------------------- |
| Alpha    | `ACTIVE`  | `11111111-1111-4111-8111-111111111111` |
| Beta     | `ACTIVE`  | `22222222-2222-4222-8222-222222222222` |
| Gamma    | `PENDING` | `33333333-3333-4333-8333-333333333333` |

The seed uses `onConflictDoNothing`, so it is safe to run repeatedly, but it does
not reset passwords or memberships that were changed manually.

## Scripts

| Script             | Exact command                               | Notes                              |
| ------------------ | ------------------------------------------- | ---------------------------------- |
| `pnpm dev`         | `tsx watch src/server.ts`                   | Reads `.env`; reloads on change    |
| `pnpm build`       | `rimraf dist && tsc -p tsconfig.build.json` | Writes `dist/`                     |
| `pnpm start`       | `node dist/server.js`                       | Requires a build                   |
| `pnpm check`       | `tsc --noEmit`                              | No database needed                 |
| `pnpm test`        | `vitest run`                                | Requires `TEST_DATABASE_URL`       |
| `pnpm test:watch`  | `vitest`                                    | Requires `TEST_DATABASE_URL`       |
| `pnpm db:generate` | `pnpm drizzle-kit generate`                 | Generates SQL from schema          |
| `pnpm db:migrate`  | `pnpm drizzle-kit migrate`                  | Applies pending migrations         |
| `pnpm db:push`     | `pnpm drizzle-kit push`                     | Direct schema push; avoid          |
| `pnpm db:studio`   | `pnpm drizzle-kit studio`                   | Opens Drizzle Studio               |
| `pnpm db:seed`     | `tsx src/db/seed.ts`                        | Refuses production                 |
| `pnpm docs:db`     | `tsx src/scripts/generate-dbml.ts`          | Writes `docs/database/schema.dbml` |

Formatting:

```bash
pnpm exec prettier --write .
pnpm exec prettier --check .
```

Repository style: 4 spaces, 80 columns, LF, double quotes, semicolons, ES5
trailing commas.

## Database workflow

1. Edit `src/db/schema/` and, if needed, `src/db/relations/`.
2. Run `pnpm db:generate`.
3. Inspect the generated SQL in `src/db/migrations/`.
4. Run `pnpm db:migrate`.
5. Update the test database with the same migration command pointed at
   `TEST_DATABASE_URL`.
6. Run `pnpm docs:db` if the DBML snapshot should be refreshed.

Do not hand-edit existing migrations. Use `db:push` only for throwaway
experiments; it does not preserve migration history. See
[database/README.md](database/README.md) for the table and constraint details.

## Development-only helpers

Mint an access token for an existing user:

```bash
pnpm exec tsx src/scripts/mint-dev-token.ts owner.a@smartpharma.dev
```

The script exits in production. Use the token in a private `.http` environment
file, not in a committed file.

Promote an existing user to `SUPER_ADMIN`:

```bash
pnpm exec tsx src/scripts/promote-super-admin.ts super.admin@example.com
```

The script is idempotent, writes `user.promoted.super_admin`, and refuses to
create a user. It is intended for bootstrap/operations, not for normal API
usage.

## Manual HTTP collections with Kulala

The collections are in `rest-client/`:

- `auth.http`
- `auth-otp.http`
- `google.http`
- `pharmacies.http`
- `invitations.http`
- `members.http`
- `admin.http`
- `rate-limit.http`

`http-client.env.json` is committed and contains the development `baseUrl`,
seeded emails, pharmacy UUIDs, the development password, an OTP placeholder, and
a Google token placeholder. `http-client.private.env.json` is gitignored and is
where real tokens belong.

Workflow:

1. Start the dev server with `pnpm dev`.
2. Select the `default` environment in Kulala.
3. Run `auth.http` from top to bottom. Its login script stores `ACCESS_TOKEN`
   and, in development, `REFRESH_TOKEN`.
4. Run the collection you need. `pharmacies.http` uses the Alpha/Beta/Gamma
   UUIDs; `members.http` and `invitations.http` expect seeded tokens described
   at the top of each file.
5. With `MAIL_DRIVER=console`, read OTP codes and invitation links from the
   server log. Copy the invitation token into the private environment.
6. Put real Google ID tokens only in the private environment.

All security/auth blocks use `# @no-cookie-jar` unless the block is specifically
about cookie behavior. The server reads `sp_refresh` before the body, so a stale
jar turns expected `401` cases into `200` cases.

Rate-limit collection notes:

- Without `REDIS_URL`, limits are in memory; restart the dev server to clear a
  login block.
- With Redis configured, clear the relevant keys or wait for the block to
  expire.
- `RATE_LIMIT_BLOCK_SECONDS` defaults to one hour.
- Use a fresh email if you rerun a block before it expires.

## Testing

```bash
TEST_DATABASE_URL="postgresql://postgres:postgres@localhost:5432/smartpharma_test" \
    pnpm test
```

The suite needs a migrated test database. It does not run migrations for you.
See [testing.md](testing.md) for the file-by-file coverage and the safety checks.

## Troubleshooting

| Symptom                       | Fix                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------- |
| Process exits immediately     | Read the Zod error; a required env var is missing or invalid                                |
| `DATABASE_URL` error          | Start PostgreSQL and check the URL                                                          |
| `relation ... does not exist` | Run `pnpm db:migrate` against the target database                                           |
| Tests reject the database     | `TEST_DATABASE_URL` must end in `_test`                                                     |
| Login is blocked for an hour  | Restart the dev server or use Redis to clear the limiter                                    |
| Browser receives no cookie    | Use `COOKIE_SECURE=false` on local HTTP and send credentials                                |
| CORS failure                  | Add the browser origin to `CORS_ORIGINS`; restart the server                                |
| Google routes return 503      | Set `GOOGLE_CLIENT_ID` and restart                                                          |
| OTP email not visible         | Use `MAIL_DRIVER=console` and read the server log, or configure SMTP                        |
| Invitation email failed       | The invitation is `PENDING` but the token was only in the failed email; revoke and recreate |
| `db:seed` refuses             | It is running with `NODE_ENV=production`                                                    |
| `pnpm start` fails            | Run `pnpm build` first                                                                      |
| Port already in use           | Change `PORT` or stop the other process                                                     |

## Related documents

- [README](../README.md)
- [Testing](testing.md)
- [Database](database/README.md)
- [Authentication](authentication.md)
- [Known limitations](known-limitations.md)
