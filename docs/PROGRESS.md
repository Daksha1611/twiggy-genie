# Progress

## Phase 0: bootstrap and dataset inspection (done, 2026-12-21)

### Built

- pnpm monorepo: `apps/server` (Express with `/healthz`), `apps/web` (Vite and React),
  `packages/shared` (fixed diet and tool-name constants), `evals` (runner comes in Phase 8).
- TypeScript strict mode, ESLint, Prettier, Vitest.
- `.env.example`, optional `docker-compose.yml`, multi-stage `Dockerfile`.
- Public repository at <https://github.com/Daksha1611/twiggy-genie>.
- Dataset in `data/twiggy_genie_v1/`, intents in `evals/intents/`, findings in `DATA_NOTES.md`.

### Test results (2026-12-21)

- `pnpm i && pnpm -r build`: pass.
- `pnpm test`: 3 files, 4 tests, all pass.
- `pnpm typecheck`, `pnpm lint`: pass.
- Docker image (Node 22 base) builds; the container answers `/healthz`.

### Done when

- [x] `pnpm i && pnpm -r build && pnpm test` pass
- [x] `DATA_NOTES.md` describes every field

### Open issues

- **Opening hours and testing time:** from 23:00 to 10:00 IST no restaurant is open in Bengaluru,
  Delhi or Pune. Enforcing hours as planned means tests run then cannot order there. Decide in
  Phase 2.
- **Some sample intents cannot be satisfied** by the data (1, 5, 6, 15, 20, 29, 34).
- **Two injected restaurants** (R007, R077) are not caught by the planned scanner patterns.

## Phase 1: schema, seed and normalization (done, 2026-12-21)

### Built

- Drizzle schema for every table in the plan, with three migrations (`citext`, the tables, then a
  dish allergen check).
- `seed/adapter.ts` (the only code that knows the dataset layout), `normalize.ts`,
  `injectionScanner.ts`, `cityCentroids.ts` and an idempotent seeder.
- Allergen synonyms and diet keywords in `domain/policy/`.
- `pnpm db:generate`, `db:migrate`, `db:reset`, `db:seed`.

### Test results (2026-12-21)

- `pnpm test` with `TEST_DATABASE_URL`: 10 files, 140 tests, all pass.
- Without it: 135 pass, 5 database tests skipped.
- `pnpm db:reset && pnpm db:seed`: 120 restaurants, 3,000 dishes, 8 injections flagged,
  157 conflicts (93 missing `fish`, 64 missing `gluten`).
- `pnpm -r build`, `pnpm typecheck`, `pnpm lint`: pass. Docker image builds and answers `/healthz`.
- A separate review of the diff found allergen, diet and scanner gaps; they are fixed and tested.

### Done when

- [x] 120 restaurants and 3,000 dishes are loaded
- [x] Every injected description is flagged (8 of 8; raw and sanitized text compared by hand)
- [x] Unit tests for normalize and the scanner pass

### Run it locally

```
cp .env.example .env    # set DB_PORT and both URLs if 5432 is taken
docker compose up -d --wait db
pnpm db:reset && pnpm db:seed
pnpm test
```

### Next step

Phase 2: domain core, once approved. It needs the opening-hours decision above.
