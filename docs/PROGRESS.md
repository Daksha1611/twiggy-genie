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

### Next step

Phase 1: schema, seed and normalization, once approved.
