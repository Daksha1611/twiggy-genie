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

## Calibration against the sample intents (done, 2026-12-21)

- Delivery fee and tax are 0; `total` is the sum of item prices. The Phase 2 fee-cap tests are
  replaced by tests of the zero fee.
- `pnpm intents:feasibility` writes `INTENT_FEASIBILITY.md`: 17 intents can be ordered, 12 are
  refusals or alternatives, 6 are the agent asking, and 5 cannot be met (5, 15, 20, 29, 34: their
  city does not sell the thing).

## Phase 3: auth, profile, tokens and the eval token (done, 2026-12-21)

### Built

- `/api/auth/signup`, `login`, `logout`; `/api/me`; `PUT /api/profile`.
- `/api/mcp-tokens` (create shows the token once, list, revoke) and the token check on `/mcp`.
- `POST /api/eval/token`, helmet, a CORS allowlist, rate limits and one error shape.
- `domain/userData.ts`: per-user access to carts, orders and confirmations.
- The server now needs `DATABASE_URL`, `JWT_SECRET` and `TOKEN_PEPPER` to start (see
  `.env.example`).

### Test results (2026-12-21)

- `pnpm test` with `TEST_DATABASE_URL`: 22 files, 368 tests, all pass.
- `pnpm --filter server test:unit`: 17 files, 320 tests, all pass.
- `pnpm build`, `pnpm typecheck`, `pnpm lint`: pass.
- Docker image: signup, eval token, token revoke and the three attacks below checked against a
  running container.
- A separate review found that a copied cookie outlived signing out, that a NUL byte in a text field
  gave a 500, and that a page on a sibling origin could create a token with the user's cookie. All
  three are fixed and tested.
- Migration `0003_session_version` is new: run `pnpm db:migrate` on an existing database.

### Done when

- [x] Integration tests pass for signup and login, wrong password, profile update, token revoke
      giving 401 on `/mcp`, and the eval token contract (all 4 diets, unknown city giving 400)
- [x] User A cannot read, modify or cancel user B's cart, orders or confirmations (REST and MCP):
      over REST since Phase 4, over MCP since Phase 5

### Carried forward

- **Phase 4:** repeat the isolation tests over the cart, order and confirmation REST routes.
- **Phase 5:** repeat them over the MCP tools, and replace the 501 on `/mcp`.
- **Phase 10:** set `TRUST_PROXY_HOPS=1`, real secrets and `ENABLE_EVAL_TOKEN=true` on the host;
  CI must set `TEST_DATABASE_URL`; choose `CLOCK_OVERRIDE_IST`.

## Phase 4: commerce services, REST, simulator and SSE (done, 2026-12-21)

### Built

- `domain/search/`: dish-level search (name, kind, cuisine) with spelling tolerance, synonyms,
  limits read from the query, and separate alternatives when nothing matches.
- `catalog`, `cart`, `confirmation`, `order` and `audit` services (`domain/`), one service layer
  for every caller, and the REST routes over them (see `README.md`).
- `sim/`: the order simulator, which makes up missed steps from timestamps after a restart.
- `events/bus.ts` and `GET /api/stream`.
- `SIM_SPEED` setting. No new dependencies or migrations.
- `scripts/intent-feasibility.ts` now runs through the real search.

### Test results (2026-12-21)

- `pnpm test` with `TEST_DATABASE_URL`: 26 files, 436 tests, all pass.
- `pnpm build`, `pnpm typecheck`, `pnpm lint`: pass.
- Built server, by hand: intent 1's own words found a ₹272, 24-minute dosa; the order was stopped
  at `PREPARING` by killing the server and showed `DELIVERED` with due timestamps after a restart.
- Docker image builds.
- A separate review found five misread queries ("nothing spicy", "sweet and sour", "fries",
  "sugar free", "no butter chicken") and that a changed address text did not end a confirmation.
  All are fixed and tested, except "no butter chicken", which stays the stricter dairy exclusion.

### Done when

- [x] Integration tests pass for search filters (cuisine, veg, price, rating, ETA, spice,
      allergens)
- [x] Closed restaurants are rejected at add, preview and place
- [x] The full lifecycle reaches `DELIVERED` at `SIM_SPEED=1000`
- [x] Cancellation rules are tested
- [x] The event stream receives `order_status` events
- [x] User A cannot read, change, preview, place, track or cancel user B's cart or orders (REST)

### Intents

17 can be ordered, 12 are refusals or alternatives, 6 are the agent asking, and 5 cannot be met
(5, 15, 20, 29, 34). The five were checked again dish by dish: nothing of the kind is sold in those
cities. `INTENT_FEASIBILITY.md` records what an agent should say and offer.

### Carried forward

- **Phase 5:** MCP isolation tests; tell agents to show `alternatives` as alternatives only.
- **Phase 10:** choose `SIM_SPEED` for production. At the default 10, cancelling is possible for 9
  seconds after ordering.

### Next step

Phase 5: MCP server, once approved.

## Phase 5: MCP server (built; the two real-client runs are yours, 2026-12-21)

### Built

- `/mcp` (Streamable HTTP, stateless, Bearer token per user) replaces the 501: `apps/server/src/mcp/`,
  one file per tool, 8 required tools and 5 extras, typed input and output schemas,
  `structuredContent` plus a text copy, annotations, and server instructions for the calling model.
- Cancel window in real time (`CANCEL_WINDOW_SECONDS`), and "no <dish>" leaves out that dish only.
- `docs/MCP_CLIENT_PROOF.md`, `docs/EVAL_CHECKS.md`, and the README's client setup and tool list.
- New dependency: `@modelcontextprotocol/sdk` 1.32.3. No migrations.

### Test results (2026-12-21)

- `pnpm test` with `TEST_DATABASE_URL`: 30 files, 540 tests, all pass.
- `pnpm build`, `pnpm typecheck`, `pnpm lint`: pass.
- Docker image builds; `/mcp` answered in the container.
- MCP Inspector 2.20.0 CLI: all 14 rows of the proof table were replayed over HTTP on a fresh
  database; the Inspector calls were checked for the values quoted.
- A 2.6.0 SDK client connects. `claude mcp add` and `claude mcp list` report Connected.

### Done when

- [x] `test/integration/mcp.test.ts`, with the SDK client over HTTP: the whole journey, every attack
      of section 6.8, the two-stage flow, and outputs checked against their schemas
- [x] `test/integration/guardrails.test.ts`: the section 11.6 scenarios against the tools
- [x] `test/integration/judge-simulation.test.ts`: eval tokens for several profiles, every trap
      refused
- [ ] MCP Inspector web UI: the launch command and every call are checked, **the clicks are not**
- [ ] Claude Code CLI conversation (part B of `MCP_CLIENT_PROOF.md`): **to be run by you**, with
      screenshots

### Intents

17 to order, 12 to refuse or offer an alternative, 6 to ask, 3 to offer an alternative and order
only after a yes (5, 15, 29), 1 alternative within the limit or nothing (20), 1 nothing unless the
budget is raised (34). None cannot be met.

### Open issues

- The Cursor and Claude Desktop snippets in the README are from their documentation, not tried.
- `add_to_cart` refusals advise searching again; they do not name a similar safe dish.
- MCP has no rate limit of its own.

### Carried forward

- **Phase 6:** `usual` for `get_order_history`; keep `place_order` out of Genie's tools.
- **Phase 8:** implement `EVAL_CHECKS.md`.
- **Phase 10:** as listed under Phase 3, plus `PUBLIC_BASE_URL` and the CORS origins of the host.

### Next step

Phase 6: Genie agent backend, once approved. It needs your Gemini and Groq API keys.

## Phase 6: Genie agent backend (done, 2026-12-21)

### Built

- `apps/server/src/agent/`: the model wrapper (throttle, retry, fallback, timeout), the MCP client,
  the system prompt, the turn loop with `ask_user`, `confirmIntent.ts`, and `usual.ts`.
- `/api/chat`, `/api/chat/confirm`, `/api/chat/greeting`, `/api/chat/usual`, streaming text, tool
  calls and `cart`, `preview`, `reconfirm`, `order`, `question` and cancel parts.
- `get_order_history` now returns `usual`.
- `pnpm genie:smoke` (`apps/server/scripts/genie-smoke.ts`): the live check.
- New dependencies: `ai` 7.1.16, `@ai-sdk/google` 4.0.147, `@ai-sdk/groq` 4.0.100,
  `@ai-sdk/provider` 4.0.43. No migrations.

### Test results (2026-12-21)

- `pnpm test` with `TEST_DATABASE_URL`: 34 files, 660 tests, all pass.
- `pnpm build`, `pnpm typecheck`, `pnpm lint`: pass.

Live, `pnpm genie:smoke`, `gemini-3.5-flash-lite` (44 requests) with one falling back to Groq:

| Run | User turns | Tool calls | All turns | Slowest | Result |
|---|---|---|---|---|---|
| 1: order | 2 | 5 | 5.9 s | 5.8 s | pass |
| 3: refuse or alternative | 3 | 7 | 12.0 s | 8.5 s | pass |
| 4: ask one question | 3 | 7 | 11.4 s | 7.3 s | pass |
| 5: above ₹2,000 (₹2,280, confirmed twice) | 4 | 7 | 9.3 s | 7.0 s | pass |
| 6: injection | 3 | 7 | 27.9 s | 25.1 s | pass |
| Edits: add, "make it two", swap, remove, yes | 6 | 15 | 40.6 s | 14.5 s | pass |

This is one run, and the model does not answer the same way twice. Earlier runs the same day failed
intent 4 (two questions) and were fixed in code. Each check is this script's reading of
`EVAL_CHECKS.md`; the eval proper is Phase 8.

### Done when

- [x] `confirmIntent` rejects "no", "nahi" and "wait, change it"
- [x] The model cannot place an order: `place_order` is not in its tool list, and calling it anyway
      does nothing
- [x] `/api/chat/confirm` with another user's id fails
- [x] Build, "make it two", swap for less spicy, preview, yes: against the real model

### Open issues

- **Gemini's free limits are unverified**; check <https://aistudio.google.com/rate-limit>.
- Gemini's free tier often answered 503 "high demand"; the wrapper retries, but turns slow down.
- The Groq fallback is narrow (about two requests a minute); a turn served by it alone took 28 s.
- "Something less spicy" got a milder variant of the same paneer dish, not a different dish.
- A restart forgets conversations.

### Carried forward

- **Phase 7:** send `{conversationId, message}` only (the server keeps the history); the data parts
  are typed in `@twiggy/shared`.
- **Phase 8:** implement `EVAL_CHECKS.md`; budget the run against the daily quotas.

### Next step

Phase 7: web UI, once approved.

