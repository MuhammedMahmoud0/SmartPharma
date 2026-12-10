# AGENTS.md — SmartPharma Backend

SmartPharma API: Express 5 + TypeScript (CommonJS), PostgreSQL + Drizzle. The
skills in `.agents/skills/` are discovered automatically; your personal global
rules (`~/.config/opencode/AGENTS.md`) still apply on top.

## Core rules

- Match the request to a skill first; if one applies, load it before writing code.
- Follow the skill workflow exactly; stop at the human checkpoints it defines.
- Read this file and `package.json` before reading code; there is no docs index
  and `../README.md` is stale about database status.
- Ask before changing files, dependencies, schema, migrations, or running
  non-read-only commands.
- Backend owns business rules, auth, state, schema design, and API contracts.
  Do not write UI code; hand the contract to the UI layer.

## Project profile

```text
- Language/runtime: TypeScript 7 (CommonJS) on Node 26; pnpm 11.5.2
- Framework:        Express 5
- Package manager:  pnpm only (devEngines pins ^11.5.2; use pnpm dlx, not npx)
- Source layout:    src/, entry src/server.ts, build to dist/ (gitignored)
- DB/ORM:           PostgreSQL 17 + Drizzle; schema in src/db/schema + relations
- Validation:       Zod at the env boundary; add request/params/query validation
- Auth/session:     not implemented; auth module and middleware are empty
- Docs index:       none; ../README.md is stale about database status
- Commands:         dev `pnpm dev` | build `pnpm build` | start `pnpm start` | typecheck `pnpm check` | db `pnpm db:generate` then `db:migrate` | format `pnpm exec prettier --write`
- Never touch:      dist/, pnpm-lock.yaml, existing migrations, .env*
- Conventions:      Prettier 4-space/80 cols/LF; throw CustomError subclasses
```

## Intent → skill (backend)

| Intent                                                  | Skill                                                                                                             |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| New feature or endpoint                                 | `spec-driven-development` → `api-and-interface-design` → `incremental-implementation` → `test-driven-development` |
| Vague request, unclear requirements                     | `interview-me` → `spec-driven-development`                                                                        |
| Raw idea, need options first                            | `idea-refine`                                                                                                     |
| Plan that feels too large                               | `planning-and-task-breakdown`                                                                                     |
| New or changed REST/GraphQL contract                    | `api-and-interface-design`                                                                                        |
| Auth, sessions, cookies, untrusted input, third parties | `security-and-hardening`                                                                                          |
| Logging, metrics, tracing, alerting                     | `observability-and-instrumentation`                                                                               |
| Bug, failing test, unexpected behavior                  | `debugging-and-error-recovery`                                                                                    |
| Refactor or cleanup, behavior unchanged                 | `code-simplification`                                                                                             |
| Review before merge                                     | `code-review-and-quality`                                                                                         |
| Schema change, column rename/drop, removing an API      | `deprecation-and-migration` + `planning-and-task-breakdown`                                                       |
| Slow query, N+1, high CPU/memory                        | `performance-optimization`                                                                                        |
| ADRs, API docs, stale docs                              | `documentation-and-adrs`                                                                                          |
| Commit, branch, PR, release, changelog                  | `git-workflow-and-versioning`                                                                                     |
| Pipeline, quality gates, deploy                         | `ci-cd-and-automation`                                                                                            |
| Production launch, rollout, rollback                    | `shipping-and-launch`                                                                                             |
| Set or enforce a quality bar                            | `constraint-driven-development`                                                                                   |
| High-stakes change (auth, payments, irreversible ops)   | `doubt-driven-development`                                                                                        |
| Verify an approach against official docs                | `source-driven-development`                                                                                       |
| Session start, context setup                            | `context-engineering` + `using-agent-skills`                                                                      |

## Lifecycle

- DEFINE → `spec-driven-development` (+ `interview-me` when underspecified)
- CONTRACT → `api-and-interface-design`
- PLAN → `planning-and-task-breakdown`
- BUILD → `incremental-implementation` + `test-driven-development`
- HARDEN → `security-and-hardening` + `observability-and-instrumentation`
- VERIFY → `debugging-and-error-recovery`
- REVIEW → `code-review-and-quality` (+ `doubt-driven-development` when risky)
- SHIP → `shipping-and-launch` (+ `deprecation-and-migration` for breaking changes)

## Loading a skill.

- Mention `@skill-id` in a prompt, or use the `skill` tool with the exact ID.
- The ID is the directory name, e.g. `security-and-hardening` — not the
  frontmatter `name`.
- Read `SKILL.md` first; open `references/` or `scripts/` only when it tells you to.
- If a skill seems missing, confirm the folder exists as
  `.agents/skills/<id>/SKILL.md` and that the session was restarted.

## Project additions

- Only `/api/health` is routed. `src/routes/v1/index.ts` is empty and not
  mounted, while `rest-client/*.rest` points at `/api/v1`.
- Empty scaffolds: `src/modules/auth/*`, `src/db/seed.ts`,
  `src/config/{index,mail,oauth,swagger}.ts`, and
  `src/middlewares/{auth,rate-limit,validation,tenent}.middleware.ts`. Auth does
  not exist yet (`tenent` is misspelled).
- `src/app.ts` wires only JSON, pino HTTP logging, CORS, cookies, and the
  router. `helmet` and `compression` are installed but unused, and
  `cors({ origin: [] })` blocks every browser origin.
- Throw errors from `src/errors/custom.error.ts`; the error middleware returns
  `{ status, message, code?, stack? }` and hides unknown messages in production.
- `src/config/env.ts` validates only `PORT`, `NODE_ENV`, and `DATABASE_URL` and
  exits on failure. `.env` is required for `dev`/`start`; JWT variables are
  present but not validated or used.
- `req.user` / `req.tenant` are typed in `src/types/http.d.ts`, but the auth and
  tenant middleware do not populate them yet.
- Schema flow: edit `src/db/schema` + `src/db/relations` → `pnpm db:generate` →
  inspect SQL → `pnpm db:migrate`. Don't hand-edit migrations or use `db:push`
  when migration history matters. Docker Compose runs `smartpharma` on 5432.
- Feature modules live in `src/modules/<name>/` with `.routes.ts`,
  `.controller.ts`, `.service.ts`, `.repository.ts`, `.validation.ts`,
  `.types.ts`, and `index.ts`; mirror the empty `auth` scaffold.
- No test runner, test files, lint script, or CI workflows exist; `pnpm check`
  is the only static check.

### `.http` collections (Kulala)

- Add `# @no-cookie-jar` to every auth/security request that either sets a
  refresh cookie (login) or must not read a stored one (refresh, logout,
  change-password, logout-all, session revoke), and to any block that replays
  an explicit token or asserts a 401/403.
- The server reads `sp_refresh` from the cookie before the body
  (`src/lib/refresh-cookie.ts`), so a stale jar turns expected 401s into 200s.
- Omit it only when the test is specifically about cookie behavior.

## Anti-rationalization

These thoughts are wrong: "this is too small for a skill", "I can implement it
quickly", "I'll gather context first". Check for a matching skill first.
