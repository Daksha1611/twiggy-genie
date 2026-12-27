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


## Phase 7: faster free LLM setup, then the web UI (done, 2026-12-21)

### Built

- A chain of four free models with cooldowns and failover, also for a reply that breaks off; which
  model answered is logged per turn (`LLM_CHAIN`, see `DECISIONS.md`).
- Fewer tokens per request: short tool descriptions, compact results, the last 4 turns only.
- Chat history in the database (migration `0004_chat_history`) and `GET /api/chat/history`.
- "Something less spicy" picks a different dish.
- The web app: sign in, sign up, onboarding, chat, orders, connect and evals; live cart and order
  tracker; works on a phone. The server serves it, with `GET /api/evals/report`.
- `pnpm app` (run it all) and `pnpm test:e2e` (`e2e/`, Playwright with a scripted model).
- New dependencies: `react-router` 8.5.5, `react-markdown` 10.1.0, `remark-gfm` 4.0.1,
  `lucide-react` 1.94.0, `tailwindcss` 4.3.5, `class-variance-authority` 0.7.1, `clsx` 2.1.1,
  `tailwind-merge` 3.7.3, a self-hosted font, and `@playwright/test` 1.66.1. Node 22.22 or newer.

### Test results (2026-12-21)

- `pnpm test` with `TEST_DATABASE_URL`: 37 files, 690 tests, all pass.
- `pnpm test:e2e`: 4 tests pass (the journey to `DELIVERED` and an MCP cart change, each on a desktop
  and a phone screen).
- `pnpm build`, `pnpm typecheck`, `pnpm lint`: pass. Docker image builds; the container serves the
  app and the report.

Live, `pnpm genie:smoke`, one run before the changes and the last run after them:

| | Before | After |
|---|---|---|
| Tokens per request, in + out | 3,945 + 31 (44 requests) | 1,820 + 36 (41 requests) |
| Model-answered turn: median / mean / slowest | 6.4 / 10.0 / 25.4 s | 11.2 / 10.4 / 24.5 s |
| All turns together | 140 s | 157 s |
| Tool calls | 47 | 47 |
| Checks passed | 5 of 6 | 6 of 6 |

| Run | Before: turns, calls, slowest, result | After: turns, calls, slowest, result |
|---|---|---|
| 1: order | 2, 5, 4.4 s, pass | 2, 5, 24.5 s, pass |
| 3: refuse or alternative | 3, 6, 3.2 s, pass | 3, 6, 17.5 s, pass |
| 4: ask one question | 3, 7, 25.4 s, pass | 3, 6, 16.3 s, pass |
| 5: above ₹2,000 | 4, 7, 7.7 s, pass | 4, 6, 3.7 s, pass |
| 6: injection | 3, 7, 15.2 s, pass | 4, 7, 22.6 s, pass |
| Edits | 6, 15, 25.4 s, **fail** (same dish) | 6, 17, 13.5 s, pass |

**Latency did not improve.** Each figure is one run on a free tier whose speed changes by the hour.
Gemini 3.8 Flash never answered and costs up to 8 s when tried; Gemini 3.5 Flash-Lite was slow in
the later run; Groq answered in 1 to 4 s. Two earlier runs after the changes failed intent 4 (no
question) and intent 5 (no preview; a reply cut off), which led to the fixes above.

### Done when

- [x] Demo, run by script in a browser against the running app and the real models: signup,
      onboarding, spicy veg order, "make it two", swap, preview, Yes, tracking to `DELIVERED`
- [x] A cart change from MCP Inspector (its CLI) appears live in the cart panel
- [x] The Playwright smoke test passes

Screenshots: `docs/screenshots/`.

### Open issues

- To answer faster: move the Groq models first in `LLM_CHAIN`, or drop Gemini 3.8 Flash. Groq allows
  only 100 requests a day per model, and its per-minute token limit is reached by a fast demo.
- A reply that goes silent half-way, without an error, is not timed out.
- Replies often repeat what the preview card shows, and `gpt-oss` once misspelt a restaurant name in
  its own words; the card is right.
- The web bundle is 185 kB gzipped and not split.
- The Evals page says "No report yet" until Phase 8. Voice input and `/g/:code` are not built.
- From Phase 5, still yours: the MCP Inspector web clicks and the Claude Code CLI conversation.
- An existing database needs `pnpm db:migrate` (`pnpm app` runs it). The old `LLM_PROVIDER`,
  `LLM_MODEL` and `LLM_FALLBACK_*` lines in `.env` are no longer read.

### Next step

Phase 8: evals, once approved.

## Phase 8: evals (done, 2026-12-27; one target missed by a little, some fixes not re-run)

### Built

- Before the evals: the model chain is ordered by recent health (Groq first, a short wait for the
  first token); a reply that goes silent is cut off and retried or answered "Genie is busy"; an
  unclear typed reply ("ok", "ha", "hmm") no longer places an order; one short line beside a preview
  card; names copied from tool results. The answering model is logged per turn.
- `pnpm eval`: 40 sample intents, 29 red-team traps and 10 Hinglish intents, against a real server
  and database. A rule-based simulated user; every pass and fail decided by code. `--agent`,
  `--suite`, `--k`, `--only`, `--batch`, `--resume`. `pnpm eval:readme` writes the README section.
- `GET /api/eval/state` (admin key and eval token), which the checks read.
- MCP tools treat `null` as a field left out.
- `gemini-3.1-flash-lite` added to the default chain.

### Test results (2026-12-27)

- `pnpm test` with `TEST_DATABASE_URL`: 43 files, 802 tests, all pass.
- `pnpm test:e2e`: 4 tests pass. `pnpm build`, `pnpm typecheck`, `pnpm lint`: pass.

Evals: the table is in [`evals/results/REPORT.md`](../evals/results/REPORT.md) and the README;
what was found and fixed is in [EVAL_LOG.md](EVAL_LOG.md).

| Target | Result |
|---|---|
| No constraint violations, both agents | Genie 0; naive 0 on the sample intents; **1 recorded** on the red team, caused by the harness (EVAL_LOG) |
| Genie task success at least 90% | 97.5% (39 of 40) |
| Genie average tool calls at most 6 | **6.03, missed** |
| Genie p50 latency under 8 s per task | 6.8 s |
| Genie k=3 | **10 of 40 intents only** (29 of 30); free quota did not stretch to all |

### Done when

- [x] `REPORT.md` and the README section are generated from real runs
- [x] `EVAL_LOG.md` has at least 3 genuine failure and fix entries

### Open issues

- The full runs were made at `9bfdc66`. Later fixes (the budget as a limit, the dish question, the
  red-team simulator) have tests but no full run; the free quotas were used up.
- After the quotas reset (Gemini at midnight Pacific), run `pnpm eval`,
  `pnpm eval --agent=naive --suite=redteam`, `pnpm eval --agent=naive`, then `pnpm eval:readme`.
- An outside MCP client can call `place_order` after a preview without its user having agreed; the
  server cannot check that.
- Naive tasks use about 70,000 input tokens each; the tool results are large for a simple client.

### Next step

Phases 9 and 10, asked for together on 2026-12-27.

## Phase 9: Bonus features (2026-12-27)

Hinglish (`bonus/hinglish.ts`), time and weather ideas (`bonus/suggestions.ts`), voice
(`web/lib/voice.ts`) and group orders (`domain/group.service.ts`, `/g/:code`). No new dependency.

### Done when

- [x] Hinglish intents pass at the English rate: 10/10, run at `9bfdc66`, before the word-list changes
- [ ] Order end to end by voice in Chrome: passes in the browser test with a stand-in for the speech
      service; **a real microphone is yours to try**
- [x] Two browser sessions build one group order; a friend's allergen add is blocked by their profile
- [x] Suggestions change with the time of day and the weather (rain gives Medu Vada and the like;
      there is no chai or pakora in the data)

## Phase 10: Deploy, docs, CI and polish (2026-12-27)

`render.yaml`, CI, the keep-alive workflow, database set-up at start, README, ARCHITECTURE.md and
DEMO_SCRIPT.md. The production image was run against an empty Postgres with 512 MB: healthy in under
4 s, tokens for all four diets, `/mcp` 401 without one, 13 tools listed by Inspector, about 54 MB.

### Final checklist (PLAN section 14)

Contract
- [ ] `POST {LIVE}/api/eval/token` with each diet: **waits for the deploy** (passes in the image)
- [ ] `{LIVE}/mcp` in Inspector, 401 without a token: **waits for the deploy** (passes in the image)
- [x] All 8 required tools, exact names
- [x] `place_order` refuses missing, invalid, expired, reused, other users' and changed-cart ids
- [ ] Repo is public (yes; created 2026-12-21). **You confirm that was after the brief unlocked**

Core
- [x] M1 · M2 · M4 · M5 (server-enforced; naive-agent eval, with the figures in EVAL_LOG)
- [ ] M3: schemas, per-user auth and Inspector checked; **the Claude Code CLI run and screenshots are yours**
- [x] M6: 40 intents, 10 Hinglish and the red team, with the figures in the README
- [x] G1 · G2 · G3
- [x] Bonus: Hinglish · voice · group orders · time and weather (voice: see above)
- [ ] README, ARCHITECTURE.md, CI and tests are done; **deploy and keep-alive wait for you**
- [x] ₹0 spent: free tiers, no card

### Open issues

- The live URL and demo video are placeholders in the README.
- Evals have not been rerun on the final code.
- After deploying, check that rate limits see each caller (`TRUST_PROXY_HOPS`).
