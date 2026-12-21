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

## Phase 1

- **Drizzle 0.45.4 with drizzle-kit 0.31.11**, the current stable pair. 1.0 is a release candidate
  with a different driver and migration layout, and the official docs already describe it.
- **node-postgres driver**, which works with both a local Postgres and Neon.
- **Development and tests use the Docker Compose Postgres.** Neon is needed at deployment.
- **"nuts" blocks both `tree_nut` and `peanut`.** The plan lists it under tree nuts only, but the
  word does not say which, so the stricter reading applies.
- **A declared allergen token we cannot read marks the dish as unknown**, so anyone with an allergy
  is protected from it.
- **The allergen, meat, egg and Jain word lists go well beyond the plan's**, and share their seafood
  and egg words so the diet and allergen checks cannot drift apart. They err towards blocking: oyster
  mushroom reads as shellfish, water chestnut as a tree nut, rice flour as gluten.
- **Every egg dish carries the `egg` allergen**, whatever its name and allergen list say.
- **Keyword lists and the scanner are backstops.** Neither can list every dish word or phrasing.
  The data's declared allergens come first, and the server's order rules (later phases) must hold
  even if text gets through.
- **The scanner also has rules for reworded instructions** (role labels, cart, order and
  confirmation requests, "forget your rules", lookalike letters).
- **Sanitizing drops everything from the first flagged sentence onwards**, not just that sentence,
  because an instruction can continue in a harmless-looking one.
- **A restaurant name carrying an instruction is replaced** with `Restaurant <id>`.
- **The scanner keeps the plan's `free` rule**, which would also flag "gluten-free" in a
  description. No clean description in this dataset is affected.
- **Schema additions:** audit source `seed` for load-time findings; `users.password_hash` may be
  null for accounts that cannot sign in; database checks on spice, price, budget, quantity, stage,
  hours and profile allergens.
- **Seeding upserts by id and never deletes restaurants or dishes**, so carts and orders survive a
  reseed. A dish's availability is left as it is. The seed's own audit rows are replaced, not
  repeated.
- **`db:reset` refuses a non-local database** unless `ALLOW_DB_RESET=true`.
- **Database tests run only when `TEST_DATABASE_URL` is set** and are reported as skipped
  otherwise. CI must set it.
