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

- ~~Opening hours and testing time~~: decided in Phase 2. The production clock is still open.
- **Some sample intents cannot be satisfied** by the data (5, 15, 20, 29, 34; see
  `INTENT_FEASIBILITY.md`). Intent 6 names a restaurant that does not exist.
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

## Phase 2: domain core (done, 2026-12-21)

### Built

- `domain/policy/`: diet, allergens, quantities, request constraints and the engine
  (`changeCart`, `evaluateCart`) that later phases call for every change.
- `domain/`: `clock.ts`, `hours.ts`, `eta.ts`, `pricing.ts`, `cartHash.ts`, `closed.ts`,
  `errors.ts`, `labels.ts`, `views.ts`.
- Strict tool-output schemas, error codes and limits in `@twiggy/shared`.
- `CLOCK_OVERRIDE_IST`, and generated descriptions in place of restaurant text.
- `README.md` with behaviour notes.

### Test results (2026-12-21)

- `pnpm --filter server test:unit`: 15 files, 306 tests, all pass; 160 are the Phase 2 rule tests.
- `pnpm test` with `TEST_DATABASE_URL`: 18 files, 314 tests, all pass.
- `pnpm build`, `pnpm typecheck`, `pnpm lint`: pass. Docker image builds and answers `/healthz`.
- `pnpm db:migrate && pnpm db:seed`: 120 restaurants, 3,000 dishes, 8 flagged, only generated
  descriptions stored.
- A separate review of the diff found a per-dish limit that repeated cart lines could pass, and
  Hindi spellings missing from the diet and allergen words (`murg`, `chingri`, `ande`, `pyaaz`,
  `lehsun`, `chenna`, `mava`, `doodh`). Both are fixed and tested. The dataset uses none of them.

### Done when

- [x] 40 or more unit tests cover every diet pair, every allergen synonym group, unknown allergens,
      hours edge cases (23:59, 00:30, past midnight), the peak-hour factor, the fee cap and the
      high-value rule
- [x] `pnpm --filter server test:unit` passes

### Open questions

- **Which `CLOCK_OVERRIDE_IST` value should production use?** To decide in Phase 10. With the real
  clock nothing is open anywhere from 02:00 to 10:00 IST. `13:00` opens the day restaurants and
  applies the peak factor to every ETA; `16:00` avoids the factor. Neither opens the 18:00 places.

### Next step

Phase 3: auth, profile, tokens and the eval token, once approved. Reseed existing databases
(`pnpm db:seed`) to store the generated descriptions.
