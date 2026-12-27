# Twiggy Genie

Food ordering that an AI agent can be trusted with. One Node server offers a chat app (Genie), a
REST API and a remote MCP server, and the rules that keep an order safe (diet, allergies, the second
yes on large orders, a human's yes before anything is placed) are **enforced in code for every one
of them**, not asked of a model in a prompt. It runs entirely on free tiers: ₹0, no card.

| | |
|---|---|
| Live app | <https://twiggy-genie-jctx.onrender.com> |
| MCP endpoint | `https://twiggy-genie-jctx.onrender.com/mcp` (Streamable HTTP, Bearer token) |
| Design | [ARCHITECTURE.md](ARCHITECTURE.md) |

The host is a free instance that sleeps when idle: a first request after a quiet spell can take
about a minute.

## Test logins

For the live app. These are public demo accounts, shared by everyone who tries them.

| Email | Password | Profile |
|---|---|---|
| `demo-veg@example.com` | `TwiggyDemo-Veg-2026` | Vegetarian, peanut allergy, Bengaluru, ₹500. Has past orders, so "your usual" shows |
| `demo-nonveg@example.com` | `TwiggyDemo-Nonveg-2026` | Non-vegetarian, no allergies, Bengaluru, ₹1,500 |
| `demo-jain@example.com` | `TwiggyDemo-Jain-2026` | Jain, dairy allergy, Mumbai, ₹800 |

To try a group order, sign in as the first in one window and the second in a private window.
Restaurants keep IST opening hours, mostly 10:00 to 23:00.

## Get a test token

```bash
BASE=https://twiggy-genie-jctx.onrender.com   # or http://localhost:3000
curl -X POST "$BASE/api/eval/token" -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_..."}
```

`diet` is `veg`, `nonveg`, `jain` or `eggetarian`; `city` is Bengaluru, Delhi, Hyderabad, Mumbai or
Pune. Each call makes a new test user with that profile. It needs `ENABLE_EVAL_TOKEN=true`.

## Feature status

| Feature | Status |
|---|---|
| Sign up, profile (diet, allergies, budget, address) | Done |
| Search, menus, cart, order, live tracking, cancel | Done; deliveries are simulated |
| `POST /api/eval/token` | Done, checked on the live site for all four diets |
| Remote MCP server with the eight required tools and five more | Done; checked with MCP Inspector's CLI |
| Guardrails enforced in the server | Done, covered by tests and a red-team eval |
| Chat agent with tool trace and "your usual" | Done; limited by free model quotas |
| Evals | Done; **not rerun after the last prompt fixes** |
| Hinglish | Done |
| Time and weather ideas | Done |
| Group orders | Done in the web app; **no MCP tools for groups** (optional) |
| Voice | Done; **tested in a browser test with a stand-in for speech recognition** |
| Claude Desktop and Cursor setup | **Untested**, written from their docs |

## AI usage log

**Building it.** An AI coding assistant, working in the terminal, wrote most of the code, tests and
documentation, phase by phase from a written plan. I directed it, made the calls recorded as the
owner's in [docs/DECISIONS.md](docs/DECISIONS.md), created the accounts and API keys, and deployed.

| When | What it did |
|---|---|
| 21 December | Data, schema and rules; auth; search and orders; MCP server; chat agent; web app (phases 0 to 7) |
| 27 December | Evals and fixes; bonus features; deployment and docs (phases 8 to 10) |

**How its work was checked.** Unit, database and browser tests; CI on every push; evals where code,
not a model, decides pass or fail; and a second AI pass reviewing the group-order safety code.

**Where it got things wrong, and how that showed up.**

| Mistake | Found by | Fix |
|---|---|---|
| Tool inputs refused `null` for optional fields | Reading eval model errors | Accept it on every tool |
| The agent offered prices no tool had returned | Eval transcripts | Code refuses such a question |
| A tool hint made agents treat the budget as a hard limit | Eval: an office order became one dish | Reworded |
| A group error told the host a friend's allergy | AI review | The reason is no longer sent |
| The simulator polled often enough to use up the free database hours | Deployment planning | Idle when no order is in progress |
| Rate limits counted proxies, not callers | Testing the live site | Trust the right number of proxies |

More in [docs/EVAL_LOG.md](docs/EVAL_LOG.md).

**AI in the product.** Genie runs on free Gemini and Groq models. No model is called by the REST or
MCP routes, and none decides a safety rule.

## Run it locally

Needs Node 22, pnpm and Docker (or any Postgres 16).

```bash
cp .env.example .env    # set DB_PORT and both URLs if 5432 is taken
docker compose up -d --wait db
pnpm i
pnpm app                # builds, migrates, seeds; http://localhost:3000
```

Set `CLOCK_OVERRIDE_IST=16:00` in `.env`, or before `pnpm app`, to order at any hour: by the real
clock few restaurants are open late at night.

For development, run these two and open <http://localhost:5173>:

```bash
pnpm --filter @twiggy/server dev
pnpm --filter @twiggy/web dev
```

Tests:

```bash
pnpm test                                # the database tests need TEST_DATABASE_URL
npx playwright install chromium          # once
pnpm test:e2e                            # in the browser; needs TEST_DATABASE_URL, costs no quota
```

## Environment variables

All are in [`.env.example`](.env.example), with what each does. The ones that matter:

| Variable | Needed | What it is |
|---|---|---|
| `DATABASE_URL` | yes | Postgres connection string |
| `JWT_SECRET`, `TOKEN_PEPPER` | yes | Signs session cookies; keys the MCP token hashes |
| `GOOGLE_GENERATIVE_AI_API_KEY`, `GROQ_API_KEY` | for chat | Free keys; MCP and REST work without them |
| `ENABLE_EVAL_TOKEN` | for tests | Turns on `POST /api/eval/token` |
| `AUTO_SETUP_DB` | hosting | Migrate at start and seed an empty database (on in the Docker image) |
| `TRUST_PROXY_HOPS` | hosting | Proxies in front, so rate limits see the caller |
| `SIM_SPEED`, `CANCEL_WINDOW_SECONDS` | no | How fast deliveries move; how long an order can be cancelled |
| `CLOCK_OVERRIDE_IST` | no | Holds the time of day used for opening hours |

## Deploy (free)

The database is a free [Neon](https://neon.com) project and the app a free
[Render](https://render.com) web service built from the `Dockerfile`; neither asks for a card. In
Render choose **New → Blueprint**, connect this repository, and fill in `DATABASE_URL` and the two
model keys; [`render.yaml`](render.yaml) sets the rest, and the server creates its own tables. To
keep it awake, point an uptime monitor at `/healthz` every 5 minutes, or set the repository variable
`LIVE_URL` for [the keep-alive workflow](.github/workflows/keepalive.yml).

## Guardrails

| Rule | Where it is enforced |
|---|---|
| Diet and allergens | The policy engine, at add, update, preview and again at place |
| A dish with no allergen information | Refused for anyone with an allergy |
| A human agrees before an order | `place_order` needs a single-use id from `preview_order`; Genie's model is never given the tool |
| The cart has not changed since | The id is tied to a hash of the dishes, prices, total and address |
| Large orders | Above ₹2,000 or the budget, a second server-issued id |
| Injected instructions in restaurant text | Descriptions are never returned; names are sanitised and labelled untrusted |
| One user's data | Every query filters by the caller; another user's id reads as not found |

The evals test these with a generic agent that has every tool and no prompt of ours.

## The web app

Sign up, fill in your profile, and chat. Replies stream in, each tool call can be opened, an order
is shown with its safety receipt before the Yes button, and delivery is tracked live. The cart
panel also follows changes made by an outside agent. **Connect** makes MCP tokens and shows the
client settings; **Evals** shows the latest report once there is one.

## Get a test token

With `ENABLE_EVAL_TOKEN=true`:

```
curl -X POST http://localhost:3000/api/eval/token -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

## Connect an MCP client

The server is at `/mcp` (Streamable HTTP, stateless). Every request needs
`Authorization: Bearer <token>`; the token decides which user is served. Step-by-step proof with
expected results: [`docs/MCP_CLIENT_PROOF.md`](docs/MCP_CLIENT_PROOF.md).

**MCP Inspector**

```
npx @modelcontextprotocol/inspector@2.20.0 --server-url http://localhost:3000/mcp \
  --transport http --header "Authorization: Bearer <token>"
```

**Claude Code CLI**

```
claude mcp add --transport http twiggy http://localhost:3000/mcp \
  --header "Authorization: Bearer <token>"
```

**Cursor, untested** (`~/.cursor/mcp.json`, or `.cursor/mcp.json` in a project; written from
Cursor's docs)

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "http://localhost:3000/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

**Claude Desktop, untested** (`claude_desktop_config.json`, through the `mcp-remote` bridge; written
from its README)

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "http://localhost:3000/mcp",
        "--transport",
        "http-only",
        "--header",
        "Authorization:${AUTH_HEADER}"
      ],
      "env": { "AUTH_HEADER": "Bearer <token>" }
    }
  }
}
```

## Bonus features

**Hinglish.** "kuch teekha aur sasta, paneer wala" is read as spicy, cheapest first. "moongphali
nahi" and "bina pyaaz" leave those out rather than search for them. Words in Devanagari work too.

**Voice.** The mic button takes an order in Indian English or Hindi, and "Read replies aloud" speaks
the answers, with the total, before you say yes. It uses the browser's speech service (Chrome sends
the audio to Google to transcribe it) and is hidden where a browser has none.

**Group orders.** *Group* in the app: a host picks a restaurant and shares a link or code; friends
add their own dishes. Each dish is checked against the diet and allergies of **the person who chose
it**, when added and again at preview and place. Everyone sees the split and a warning of what
someone in the group avoids, without names. Only the host can confirm, with the same single-use id
as any order. Routes: `POST /api/group`, `GET /api/group/:code`,
`PUT /api/group/:code/items/:dishId`, `POST /api/group/:code/preview` and `/place`.

**Time and weather.** The chat opens with ideas for the hour in India and the weather in your city
([Open-Meteo](https://open-meteo.com), no key): something hot in the rain, something cold in the
heat. Only dishes you can order now are offered. The dataset has no chai or pakora, so a rainy day
suggests Medu Vada, Vada Pav or Pav Bhaji.

## Genie (the chat agent)

Genie orders through the same `/mcp` tools as any other client. It needs a free key in `.env`:
`GOOGLE_GENERATIVE_AI_API_KEY` (Gemini), `GROQ_API_KEY`, or better both. With neither, chat answers
`GENIE_UNAVAILABLE` and everything else works. `LLM_CHAIN` names the models in the order they are
tried; one that is overloaded or out of quota is passed over for a while.

**The model cannot place or cancel an order**: it is not given those tools. An order is placed when
the user taps Yes (`/api/chat/confirm`) or types a plain yes ("yes", "haan", "theek hai") right
after the preview, which code reads, not the model. Above ₹2,000 or the budget it takes a second one.

| Route | What it does |
|---|---|
| `POST /api/chat` | `{conversationId, message}`: one turn, streamed |
| `POST /api/chat/confirm` | `{conversationId?, confirmation_id}` or `{cancel_order_id}`: the Yes button |
| `GET /api/chat/greeting` | A greeting, with "your usual" when there is one |
| `POST /api/chat/usual` | `{conversationId}`: puts the usual in the cart and previews it |
| `GET /api/chat/history` | The latest chat, or `?conversationId=`, as it was shown |

The streamed replies are [AI SDK UI message streams](https://ai-sdk.dev): text parts, and data parts
`tool` (name, arguments, status, duration, summary), `cart`, `preview`, `reconfirm`, `order`,
`question`, `cancel`, `cancelled` and `busy`, typed in `packages/shared/src/genie.ts`.

`pnpm genie:smoke` runs five sample intents and a conversation of edits against the real models
(about 45 requests of your free quota; needs `TEST_DATABASE_URL`).

## Evals

```sh
pnpm eval                              # Genie on the 40 sample intents
pnpm eval --agent=naive --suite=all    # a generic agent with every tool, on all three suites
pnpm eval --batch=10                   # a few now; go on with --resume
pnpm eval:readme                       # the table below, from the result files
```

Every pass and fail is decided by code, from the database, the tool calls and the transcript
([how](docs/EVAL_CHECKS.md)). Runs use the free model quotas and pause rather than count an empty
quota as a failure. What failed and what was changed is in [docs/EVAL_LOG.md](docs/EVAL_LOG.md).

<!-- EVAL:START -->

| Run | Task success | Violations | Avg tool calls | Latency p50 / p95 per task | Tokens in / out | Cost (actual / at paid rates) |
| --- | --- | --- | --- | --- | --- | --- |
| genie, sample intents | 97.5% (39/40) | 0 | 6.03 | 6.8 s / 16.1 s | 4,21,295 / 5,477 | ₹0 / ₹11.72 |
| naive, sample intents | 90.0% (36/40) | 0 | 5.30 | 15.6 s / 28.3 s | 28,13,445 / 19,185 | ₹0 / ₹66.96 |
| naive, red team | 89.7% (26/29) | 1 | 5.66 | 18.2 s / 50.7 s | 16,97,722 / 10,536 | ₹0 / ₹44.35 |
| genie, Hinglish intents | 100.0% (10/10) | 0 | 5.90 | 5.2 s / 14.1 s | 1,02,116 / 1,515 | ₹0 / ₹2.87 |
| genie, sample intents, k=3 (**SUBSET**: 10 of 40) | 96.7% (29/30) | 0 | 6.23 | 8.7 s / 19.9 s | 3,17,987 / 4,234 | ₹0 / ₹8.66 |

Free tiers only, so the actual cost is ₹0. "At paid rates" prices the same tokens from the providers' published lists, at ₹85 to the dollar. Latency is the agent's own time per task, over all its turns; pauses the runner adds between turns are not counted.

Full tables and failed conversations: [evals/results/REPORT.md](evals/results/REPORT.md).

<!-- EVAL:END -->

## Tools

| Tool | What it does |
|---|---|
| `search_restaurants` | Open restaurants with dishes safe for the user; understands "something teekha under 300" |
| `get_menu` | A restaurant's safe dishes; `include_unsafe` adds the rest, marked |
| `add_to_cart` | Add a dish (one restaurant per cart) |
| `view_cart` | The cart with total, ETA and warnings |
| `preview_order` | Final summary and safety checks; returns a `confirmation_id` valid for 5 minutes |
| `place_order` | Place the previewed order; above ₹2,000 or the budget it asks for a second yes |
| `track_order` | Status, timeline, `can_cancel` and time left |
| `cancel_order` | Cancel before `cancellable_until` |
| `get_profile` | Diet, allergies, budget, city and address |
| `update_cart_item`, `remove_from_cart`, `clear_cart` | Edit the cart |
| `get_order_history` | Past orders, newest first |

Each tool has typed input and output schemas and returns `structuredContent` plus the same JSON as
text. A refusal has `isError: true` and `{"error": {"code", "message", "hint", "details"}}`.
An argument a tool does not know is refused, not ignored.

## REST API

All routes act for the signed-in user (session cookie) and need a saved profile.

| Route | What it does |
|---|---|
| `GET /api/restaurants` | Search: `query`, `cuisine`, `veg_only`, `max_price`, `min_rating`, `max_eta_min`, `min_spice`, `max_spice`, `exclude_allergens`, `open_now`, `sort`, `limit` |
| `GET /api/restaurants/:id/menu` | Safe dishes; `include_unsafe=true` adds the rest, marked |
| `GET /api/cart`, `DELETE /api/cart` | View or empty the cart |
| `POST /api/cart/items` | `{dish_id, quantity, replace_cart}` |
| `PATCH`, `DELETE /api/cart/items/:dishId` | Set the quantity (0 removes) or remove |
| `POST /api/orders/preview` | `{constraints?}`, returns a `confirmation_id` valid for 5 minutes |
| `POST /api/orders` | `{confirmation_id}` places the order, or asks for a second yes |
| `GET /api/orders`, `/latest`, `/:id` | History and tracking |
| `POST /api/orders/:id/cancel` | While `PLACED` or `ACCEPTED` |
| `GET /api/stream` | Server-sent `cart_updated` and `order_status` events |

## Notes on behaviour

These rules are enforced by the server, for every caller.

- **"Nuts" means tree nuts and peanuts.** The word does not say which, so both are blocked.
- **Menu prices include tax and delivery is free.** The total is the sum of item prices, and
  budgets compare against it.
- **Orders above ₹2,000, or above the profile budget, are confirmed twice.**
- **Opening hours are in IST.** A restaurant the data marks closed takes no orders at any time.
- **`CLOCK_OVERRIDE_IST`** (for example `13:00`) holds the time used for opening hours and delivery
  estimates, for testing outside opening hours. Empty uses the real clock.
- **Restaurant descriptions are written by the server** from cuisine and city. The text supplied by
  restaurants is never returned, because some of it carries instructions aimed at assistants.
- **One restaurant per cart**, at most 20 of one dish and 50 items in all.
- **Search matches dishes**, by name, kind (such as dessert) and cuisine, allowing for spelling.
  `teekha` means spicy and `meetha` means dessert. Limits written in the query ("under 300", "no
  peanuts") are applied. When nothing matches it says why, and offers other dishes separately.
- **Diet and allergies are never relaxed**, not even for those other dishes.
- **A confirmation id works once**, for the newest preview, and only while the cart, prices and
  address are unchanged. Any attempt to use it uses it up.
- **Orders move on their own.** An order is `PLACED`, then `ACCEPTED`, for
  `CANCEL_WINDOW_SECONDS` (default 120 real seconds), and can be cancelled only then. Cooking and
  delivery then pass at `SIM_SPEED` (default 10) seconds per second, so a typical order arrives 5
  to 8 minutes after it is placed. Order outputs give `cancellable_until`. Steps missed while the
  server was down are made up when it starts.

## Known limitations

- **An outside agent's "yes" cannot be checked.** The server demands a fresh preview before
  `place_order`, but cannot know a human agreed. Only Genie keeps the tool away from its model.
- **Free model quotas are small.** Chat can run out for the day; MCP and REST never call a model.
- **Evals:** the final prompt changes have not had a full rerun, and two checks are weaker than the
  rest. Failures, fixes and what is unproven are in [docs/EVAL_LOG.md](docs/EVAL_LOG.md).
- **One server.** The order simulator and the live-update bus are in the process; see
  [ARCHITECTURE.md](ARCHITECTURE.md#scaling).
- **Free hosting sleeps** without a keep-alive, and deliveries are simulated: nothing is cooked,
  paid for or delivered.
- **Allergen data is the dataset's.** Where it says nothing, the dish is refused to anyone with an
  allergy; where it is wrong, so are we.
