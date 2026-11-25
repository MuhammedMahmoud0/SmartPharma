# AGENTS.md

SmartPharma backend: Express 5 + TypeScript (CommonJS) API. Early-stage scaffold — most feature code is still empty placeholders, so verify a module exists before assuming it works.

## Commands

- `pnpm install` — pnpm 11 only (enforced via `devEngines`); do not use npm/yarn.
- `pnpm dev` — `tsx watch src/server.ts`, serves `http://localhost:4000/api`; health is `GET /api/health`.
- `pnpm check` — `tsc --noEmit`. This is the only reliable static check right now.
- `pnpm build` — `rimraf dist && tsc` → CommonJS in `dist/`; `pnpm start` runs `dist/server.js`.
- `pnpm exec prettier --write <path>` — there is no `format` script. Config: 4-space indent, 80 cols, LF.

## Broken / absent — don't trust blindly

- No linting is configured: the `lint`/`lint:fix` scripts, ESLint config, and ESLint deps were all removed. Don't run or reintroduce `pnpm lint`; Prettier is the only style tool.
- `pnpm db:generate|migrate|push|studio` fail: no `drizzle.config.*` and no schema files exist. A config + schema must be created first.
- No test runner, test files, or CI workflows exist. Do not invent `pnpm test`.
- These files are 0 bytes and intentionally unimplemented: `src/modules/auth/*`, `src/routes/v1/index.ts`, `src/db/*`, `src/config/{index,mail,oauth,swagger}.ts`, `src/middlewares/{auth,rate-limit,validation}.middleware.ts`. Auth does not exist yet.

## Layout and wiring

- `src/server.ts` → `src/app.ts`; router is mounted at `/api`. `src/routes/index.ts` defines `/health` inline; the `v1` router is not mounted.
- `app.ts` only wires `express.json`, pino HTTP logging, CORS, cookies, and the router. `helmet`, `compression`, `morgan`, `bcrypt`, `jsonwebtoken`, `pg`, and `drizzle-orm` are installed but unused — don't assume security headers, compression, or DB access exist yet.
- Feature modules live under `src/modules/<name>/` with `.routes`, `.controller`, `.service`, `.repository`, `.validation`, `.types`, `index.ts`. Only the `auth` directory exists (empty), so mirror this layout for new modules.
- Errors: throw classes from `src/errors/custom.error.ts`; `src/middlewares/error.middleware.ts` serializes them as `{ status: "fail"|"error", message, code?, stack? }` and hides non-`CustomError` messages in production. Add new error classes there instead of calling `res.status` directly.
- `src/config/env.ts` validates env with zod at import time and calls `process.exit(1)` on failure. Only `PORT`, `NODE_ENV`, `DATABASE_URL` are validated; JWT secret vars exist in `.env` but their schema entries are commented out.
- `req.user` / `req.tenant` augmentation is declared in `src/types/http.d.ts` for both `http.IncomingMessage` and `Express.Request`.

## Gotchas

- `cors({ origin: [] })` in `src/app.ts` blocks every browser origin; add origins when wiring a frontend.
- docker-compose creates Postgres database `smartpharma` on port 5432, but `.env.example` still points `DATABASE_URL` at `chat_app`. The real, gitignored `.env` uses `smartpharma`.
- `.env` must exist before `pnpm dev`/`pnpm start` (env parsing exits the process); `pnpm check` and `pnpm build` do not load it.
- `dist/` is present but not in `.gitignore`; `pnpm build` deletes and regenerates it. Never hand-edit `dist/`.
- `rest-client/*.rest` uses `http://localhost:4000/api/v1`, but that router is empty and unmounted — point requests at `/api/health` until v1 is implemented.

## Package manager

- This project uses pnpm only. Never use npm or npx.
- Use `pnpm dlx <pkg>` instead of `npx <pkg>`.
- Install with `pnpm add`, run scripts with `pnpm run`.
