# SmartPharma

A multi-tenant pharmacy management platform. The repo holds two independent apps: an implemented backend API and a frontend that is still a Vite starter.

| Folder | Stack | Port |
| --- | --- | --- |
| `SmartPharma-Backend` | Express 5, TypeScript, Drizzle ORM, PostgreSQL, Redis | 4000 |
| `SmartPharma-Frontend` | React 19, TypeScript, Vite | 5173 |

## Project structure

```
SmartPharma/
├── SmartPharma-Backend/
│   ├── src/
│   │   ├── config/        # env validation, logging, mail, OAuth, Redis
│   │   ├── db/            # Drizzle schema, relations, migrations, seed
│   │   ├── errors/        # CustomError classes
│   │   ├── lib/           # JWT, passwords, OTP, tokens, mail, audit, rate limits
│   │   ├── middlewares/   # auth, tenant, validation, origin, errors, rate limit
│   │   ├── modules/       # auth, pharmacies, invitations, members, admin
│   │   ├── routes/        # /api and /api/v1 wiring
│   │   ├── scripts/       # dev token, super-admin promotion, DBML
│   │   └── app.ts         # Express app wiring
│   ├── tests/             # Vitest + Supertest integration tests
│   ├── docs/              # architecture, auth, tenancy, API reference
│   └── docker-compose.yml # PostgreSQL 17 + Redis 7
└── SmartPharma-Frontend/
    └── src/               # React app (Vite scaffold, not wired to the API)
```

## Getting started

### Prerequisites

- Node.js 26
- [pnpm](https://pnpm.io) 11.5.2 (enforced by the backend; npm/yarn are not supported)
- Docker with Compose, or local PostgreSQL 17 and Redis 7
- `openssl` for generating local secrets

### Backend

```bash
cd SmartPharma-Backend
pnpm install
cp .env.example .env
```

Replace the placeholder `ACCESS_TOKEN_SECRET` and `OTP_HMAC_SECRET` in `.env` with two independent values:

```bash
openssl rand -base64 48
openssl rand -base64 48
```

Start the services, create the test database once, apply migrations, and seed fixtures:

```bash
docker compose up -d postgres redis
docker exec -it SmartPharma-postgres createdb -U postgres smartpharma_test
pnpm db:migrate
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/smartpharma_test" pnpm db:migrate
pnpm db:seed
pnpm dev                      # http://localhost:4000/api
```

Useful URLs:

- Health check: `GET http://localhost:4000/api/health`
- Swagger UI (development only): `http://localhost:4000/api/docs`
- Versioned API: `http://localhost:4000/api/v1`

Seeded users all use the password `Dev123456!` (for example `owner.a@smartpharma.dev`). This is local-only; never reuse it elsewhere.

Scripts:

| Command | Description |
| --- | --- |
| `pnpm dev` | Run with hot reload (`tsx watch`) |
| `pnpm check` | Type-check `src/`, `tests/`, and config files |
| `pnpm test` | Run the Vitest integration suite (needs a migrated test DB) |
| `pnpm build` | Compile production output to `dist/` |
| `pnpm start` | Run the compiled build |
| `pnpm db:generate` / `db:migrate` | Create and apply migrations |
| `pnpm db:seed` | Insert development fixtures |
| `pnpm db:studio` | Open Drizzle Studio |
| `pnpm docs:db` | Regenerate the DBML snapshot |

Environment: `src/config/env.ts` validates `.env` with Zod and exits on invalid input. The full variable table lives in [SmartPharma-Backend/README.md](SmartPharma-Backend/README.md#environment-variables). Highlights: `DATABASE_URL`, `TEST_DATABASE_URL`, `ACCESS_TOKEN_SECRET`, `OTP_HMAC_SECRET`, `REDIS_URL`, `CORS_ORIGINS`, `MAIL_DRIVER` (`console` locally, rejected in production).

### Frontend

```bash
cd SmartPharma-Frontend
pnpm install
pnpm dev                      # http://localhost:5173
```

| Command | Description |
| --- | --- |
| `pnpm dev` | Start Vite dev server |
| `pnpm build` | Type-check and build for production |
| `pnpm lint` | Run ESLint |
| `pnpm preview` | Preview the production build |

## API summary

All routes are under `/api/v1` unless noted; `/api/health` is the only unversioned route.

| Area | Routes |
| --- | --- |
| Auth | register, login, refresh, logout, `me`, sessions, logout-all |
| Email / OTP | email verify, resend, password forgot/reset/change |
| Google | sign-in, link, unlink |
| Pharmacies | create, mine, current, edit, resubmit |
| Invitations | create/list/revoke, accept |
| Members | list, change role, suspend, reactivate, remove, leave |
| Admin | list pharmacies, approve, reject (`SUPER_ADMIN`) |

Pharmacy-scoped routes require an `X-Pharmacy-Id` UUID header plus an active membership. See [docs/api-reference.md](SmartPharma-Backend/docs/api-reference.md) for request/response details.

## Current status

- Backend authentication, sessions, email verification, password reset, rate limiting, Google sign-in, pharmacy onboarding, admin review, invitations, and member management are implemented.
- The test suite runs against a real PostgreSQL database (`smartpharma_test`) and mocks only email and Google.
- The frontend is still the default Vite starter template and is not connected to the API.
- No CI, lint script, or coverage reporting exists yet; `pnpm check` and `pnpm test` are run manually.
- Known gaps (no ownership transfer, no PostgreSQL RLS, no cleanup jobs, etc.) are listed in [docs/known-limitations.md](SmartPharma-Backend/docs/known-limitations.md).

## Conventions

- Backend modules live in `src/modules/<name>/` with `*.routes.ts`, `*.controller.ts`, `*.service.ts`, `*.repository.ts`, `*.validation.ts`, `*.types.ts`.
- Throw errors from `src/errors/custom.error.ts` instead of calling `res.status` directly.
- Backend code style is Prettier (4-space indent, 80 columns, LF, double quotes):

  ```bash
  pnpm exec prettier --write .
  ```

## Documentation

- [Backend README](SmartPharma-Backend/README.md) — setup, env vars, auth/tenant flows, roadmap
- [Documentation index](SmartPharma-Backend/docs/README.md) — architecture, authentication, authorization, multi-tenancy, security, database, API reference, testing

## Notes

- Never commit `.env` files, tokens, or `http-client.private.env.json` — use `.env.example` as the template.
- Do not hand-edit `dist/` or existing migrations; both are generated.
