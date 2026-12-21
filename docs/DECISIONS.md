# Decisions

## Phase 0

- **Node 22.12 or newer.** The plan allows Node 20+, but Node 20 is past end of life and the current
  Vitest requires 22.12. Docker uses `node:22-alpine`.
- **TypeScript 6.0, not 7.** `typescript-eslint` supports TypeScript below 6.1.
- **Exact versions** in every `package.json`, with a committed lockfile.
- **Tailwind, shadcn/ui, Drizzle, the MCP SDK and the AI SDK are not installed yet.** Each is added in
  the phase that first uses it, after checking its current docs.
- **`@twiggy/shared` is consumed as built output**, so `pnpm test` builds it first.
- **One root Vitest run** covers all packages; `pnpm --filter server test:unit` runs server unit tests.
- **Docker Compose Postgres is optional.** Set `DB_PORT` if 5432 is already taken on your machine.
- **Naming compatible MCP clients is allowed** in `README.md` and `docs/MCP_CLIENT_PROOF.md`, as
  product documentation.
- **The dataset is committed as delivered**, including its injected descriptions; the zip is not.
- **The adapter reads the JSON files.** The CSV copies hold the same values.
- **Dataset differences and their handling** are tabled in `DATA_NOTES.md`. The two that matter most:
  the scanner needs patterns beyond the plan's list, and the eval must allow for intents the data
  cannot satisfy.
