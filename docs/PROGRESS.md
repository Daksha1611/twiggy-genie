# Progress

## Phase 0: bootstrap and dataset inspection (in progress)

### Built

- pnpm monorepo: `apps/server` (Express with `/healthz`), `apps/web` (Vite and React),
  `packages/shared` (fixed diet and tool-name constants), `evals` (empty until Phase 8).
- TypeScript strict mode, ESLint, Prettier, Vitest.
- `.env.example`, optional `docker-compose.yml`, multi-stage `Dockerfile`.
- Public repository at <https://github.com/Daksha1611/twiggy-genie>.

### Test results (2026-12-21, fresh checkout)

- `pnpm i && pnpm -r build`: pass.
- `pnpm test`: 3 files, 4 tests, all pass.
- `pnpm typecheck`, `pnpm lint`: pass.
- Docker image (Node 22 base) builds; the container answers `/healthz`.

### Done when

- [x] `pnpm i && pnpm -r build && pnpm test` pass
- [ ] `DATA_NOTES.md` describes every field (waiting for the data files)

### Open issues

- The challenge data and the 40 intents have not been added to `data/`, so nothing has been copied
  to `evals/intents/` either.

### Next step

Add the data files, inspect them, write `DATA_NOTES.md`, and close Phase 0.
