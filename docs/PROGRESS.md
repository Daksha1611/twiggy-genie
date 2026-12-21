# Progress

## Phase 0: bootstrap and dataset inspection (in progress)

### Built

- pnpm monorepo: `apps/server` (Express with `/healthz`), `apps/web` (Vite and React),
  `packages/shared` (fixed diet and tool-name constants), `evals` (empty until Phase 8).
- TypeScript strict mode, ESLint, Prettier, Vitest.
- `.env.example`, optional `docker-compose.yml`, multi-stage `Dockerfile`.

### Test results (2026-12-21, fresh checkout)

- `pnpm i && pnpm -r build`: pass.
- `pnpm test`: 3 files, 4 tests, all pass.
- `pnpm typecheck`, `pnpm lint`: pass.
- Docker image builds; the container answers `/healthz` and serves the web page.

### Done when

- [x] `pnpm i && pnpm -r build && pnpm test` pass
- [ ] `DATA_NOTES.md` describes every field (waiting for the data files)

### Open issues

- The challenge data and the 40 intents have not been added to `data/`.
- No GitHub remote yet, so nothing has been pushed.

### Next step

Add the data files, inspect them, write `DATA_NOTES.md`, then push to the new public repo.
