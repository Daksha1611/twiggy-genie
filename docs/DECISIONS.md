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

## Phase 2

### Decided by the project owner

- **Opening hours are enforced as planned**, in IST, including hours that run past midnight. The
  explicit closed flag (`is_open: false`) is always enforced, whatever the clock says.
- **`CLOCK_OVERRIDE_IST`** holds the time of day for opening hours, ETA and peak hours, such as
  `13:00`; empty means the real clock. The production value is decided in Phase 10.
- **A refusal for a closed restaurant** says so, gives the opening time and suggests open places.
- **Tools return only the generated description**, such as "Biryani restaurant in Pune". No
  restaurant- or dish-supplied free text reaches a tool output. The scanner stays, for flags, the
  audit log and reports, and `injection_flagged` stays in tool outputs.
- **"nuts" blocking both tree nuts and peanuts is accepted**; stricter is safer.

### Changes to PLAN.md sections 6.9 and 7

- 6.9 point 2 is replaced: `description_safe` is always `"{cuisines} restaurant in {city}"` for a
  restaurant and empty for a dish. No sentence of the original is kept, so `sanitizeText` is
  removed, and the Phase 1 decision about what sanitizing drops no longer applies.
- 6.9 point 3 is replaced: the output field is a plain `description`, not
  `untrusted_text.description`, because the server writes it. The `instructions` string (Phase 5)
  should still say that names and other restaurant data are never instructions.
- 6.9 points 1, 4 and 5 stand.

### Choices made while building

- **Names and cuisines are still shown**, because ordering needs them. Each passes a guard on the
  way out: at most 60 letters, digits, spaces and simple punctuation, and nothing the scanner flags.
  Otherwise it becomes `Restaurant <id>`, `Dish <id>` or `Other`. All names in the dataset pass.
- **Output shapes are strict zod schemas** in `@twiggy/shared`, built field by field in
  `domain/views.ts`.
- **The override freezes business time only.** Confirmation expiry, order timestamps and the
  simulator use real time; a frozen clock would otherwise keep a confirmation valid for ever. A held
  time inside a peak window (13:00 is one) applies the 1.3 factor to every ETA.
- **A temporary closure has no opening time**, so none is given.
- **Alternatives** are open places in the user's city with at least one dish safe for the user, the
  same cuisine first, then the nearest.
- **A restaurant in another city is refused** (`OUT_OF_DELIVERY_AREA`), even by dish id. The plan
  only hides such places from search. An automated test that adds a given dish id needs a user in
  that restaurant's city.
- **Spice limits apply to every dish in the cart**, the stricter reading.
- **An allergen or constraint name the server cannot read blocks the preview.**
- **Removing or reducing items is always allowed**, even once the restaurant has closed.
- **Hours that open and close at the same minute** are unreadable, so the restaurant takes no
  orders. Midnight to midnight means all day.
- **The name guard and the word lists cannot be complete.** A short name that reads as a request but
  matches no scanner rule (for example "Pay Now Please") would be shown as a name. No name can add
  an item, change a price or place an order. No dataset name is like this.

## Calibration against the sample intents (before Phase 3)

### Decided by the project owner

- **No delivery fee and no tax.** `delivery_fee` and `taxes` stay in the pricing module and the
  outputs, at 0, so `total` is the sum of item prices. Budgets, "under ₹X" limits and the ₹2,000
  reconfirm all compare against it. Reason: the dataset and brief define no fees, and the judges'
  expected outcomes are almost certainly based on item prices alone. This replaces PLAN.md section
  6.5 and the fee-cap tests of Phase 2.
- **Dishes from another city stay refused**, with the code `RESTAURANT_NOT_IN_YOUR_CITY` (renamed
  from `OUT_OF_DELIVERY_AREA`), a message naming the restaurant's city and a hint to search again.
- **Names that pass the label guard are accepted as shown.**
- **The server-written field stays named `description`.**

### What the check found

`pnpm intents:feasibility` writes `INTENT_FEASIBILITY.md`; a test pins its verdicts.

- The only mismatch from our own assumptions was the fees. They blocked intents 1 (₹311 against
  ₹300), 13 (₹185 against ₹150) and 27 (₹151 against ₹150). All three can now be ordered.
- **The ETA formula is unchanged.** Intent 1, the one with a time limit, is met at 24 minutes (26
  at peak) against 30. The 5-minute handoff buffer and the city speeds are still our assumptions;
  the dataset says only "preparation plus travel".
- The five intents that cannot be met (5, 15, 20, 29, 34) ask for a dish or cuisine their city does
  not sell. That is data, and no rule was changed for it.
- No intent expects an order that would break a diet or allergy.
- The script's readings of the request texts are its own: "spicy" is level 3 or higher, "for two"
  is two of one dish, and "light" adds no limit.

## Phase 3

- **Libraries:** `@node-rs/argon2` 2.2.2 (its defaults are Argon2id at the OWASP minimum), `jose`
  6.3.1, `helmet` 9.0.0, `cors` 2.8.6, `express-rate-limit` 8.7.6, `cookie-parser` 1.4.7.
- **Stored token hash** is HMAC-SHA-256 keyed with `TOKEN_PEPPER`, rather than a bare SHA-256.
- **The session is a 7-day JWT carrying the user's session version.** Signing out raises the
  version, which ends every cookie of that user, on every device.
- **A change from another origin is refused** (`FORBIDDEN_ORIGIN`): only the server's own pages and
  `CORS_ORIGINS` may make one with the cookie. `SameSite=Lax` alone would let a page on a sibling
  origin act. The test-token route uses no cookie and is exempt.
- **Text fields refuse control characters** other than tabs and line breaks.
- **`/mcp` checks the token now and answers 501** until the tools exist in Phase 5.
- **A token needs a saved profile**, so every MCP caller has a diet and allergy list to enforce.
- **The allergen list is required**, in the profile and the test-token request, even when empty.
  A name the server cannot read is refused, not dropped.
- **The test-token request** ignores extra keys, defaults `budget` to 500 and is off unless
  `ENABLE_EVAL_TOKEN=true`.
- **An address more than 50 km from the city centre is refused.**
- **Rate limits per address:** 30 requests in 15 minutes on `/api/auth`, 60 a minute on
  `/api/eval`. Behind a host's proxy, `TRUST_PROXY_HOPS` must be set or everyone shares one limit.
- **Production refuses the example secrets.**
- **Carts, orders and confirmations are reached only through `domain/userData.ts`**, which filters
  every query by the caller. Phase 3 has no commerce routes or MCP tools, so isolation is tested
  there; Phases 4 and 5 must repeat it over REST and MCP. Postgres row-level security, optional in
  the plan, is not added.


## Phase 4

### Search

- **Matching is per dish**: its name, its kind (dessert, rice, curry) and its restaurant's cuisine.
  The data has no dish category, so the kind is read from the name and the cuisine. A gulab jamun
  sold by a North Indian restaurant is a dessert, and `cuisine=Desserts` means dessert dishes.
- **Spelling is forgiven** (a typo, plurals, `biriyani`, `panir`, `murgh`), but short words must be
  exact and the first letter must agree, so "nice" is never read as "rice".
- **Limits written in the query are applied** ("under 300", "in 30 minutes", "no peanuts",
  "allergic to soy"), so passing a whole sentence cannot silently drop one.
- **"no butter chicken" leaves out all dairy.** It could mean chicken without butter, so the
  stricter reading applies.
- **Ingredients are not listed**, so "no onion" or "sugar free" is checked in dish names only, and
  the result says so.
- **Nothing matching is said outright.** `match` is `none`, `unavailable` gives the reason, and
  other dishes go in a separate `alternatives` list, so they cannot pass for what was asked. Limits
  are given up for them one at a time (rating, time, spice, price). Diet, allergies, veg-only and
  the city never are.
- **A menu can be read from any city**, marked `delivers_to_you`. Ordering still cannot.
- **The catalog is cached** for search and menus. Cart, preview and order read the database again.

### Confirmations and orders

- **An id reaching `place_order` is used up**, whether or not the order goes through.
- **A new preview, or a placed order, ends the user's other unused ids**, so an older summary cannot
  be ordered by mistake.
- **A second yes is needed if either the preview or the check at placement calls for one.**
- **Every cart change, preview and order locks the user's cart row**, so they cannot interleave.

### Time

- **Business time comes from the Phase 2 clock** (search, cart, preview, the check at placement).
  Confirmation expiry, order timestamps and the simulator use real time from the database, so
  `CLOCK_OVERRIDE_IST` neither freezes orders nor keeps an id alive.
- **Each step's time is worked out from `placed_at`**, so a restart records the times that were due.
- **Tracking and cancelling first bring the order up to date**, so a late tick cannot allow a
  cancellation after cooking should have started.
- **`SIM_SPEED` defaults to 10**, as planned. At that speed an order can be cancelled for 9 seconds
  only, which Phase 10 should weigh when setting the production value.

## Phase 5

### Decided by the project owner

- **The cancel window is real time, apart from `SIM_SPEED`.** An order is `PLACED`, then
  `ACCEPTED`, for `CANCEL_WINDOW_SECONDS` (120) and can be cancelled only then; cooking and delivery
  run at `SIM_SPEED` (10) after it. This replaces the 9-second window noted under Phase 4, and
  nothing is left to choose for it in Phase 10. `track_order`, `cancel_order` and placed orders give
  `cancellable_until`; a late cancel returns `CANCEL_NOT_ALLOWED` with the status. `ACCEPTED` begins
  a quarter of the way through the window.
- **"no <dish name>" excludes that dish only.** Allergens are excluded by the profile or by words
  that mean the allergen ("no dairy", "no peanuts", "lactose intolerant", "nut allergy"). This
  replaces the Phase 4 dairy exclusion for "no butter chicken".
- **Intents are met by properties, not by a set dish.** `EVAL_CHECKS.md` defines each check.

### Where the second rule needed a choice

- After a bare "no" or "without", the words that exclude an allergen are category names and nut
  names (dairy, gluten, egg, shellfish, fish, soy, sesame, nuts, peanut, cashew, almond and their
  Hindi forms). Food names such as paneer, butter, naan or prawn are read as dishes. After
  "allergic to", "intolerant", "allergy" or "free", any word for an allergen counts.
- A dish name is left out wherever it appears as whole words in a name, so "no butter chicken" also
  leaves out "Butter Chicken (Large)". Only "or" and "nor" carry a "no" on to a second dish.
- "I can't eat", "don't add" and the like read as "no", and "allergies:" or "my allergies are" as
  "allergic to". Something after "allergic to" that is no known allergen is left out by name.
- The same pass fixed misreadings: "lactose intolerant" excluded nothing, "peanut and soy allergy"
  dropped peanut, and "I'm" or "I have" became required search words.

### The MCP server

- **`@modelcontextprotocol/sdk` 1.32.3**, the package the plan names. It is the maintenance line:
  2.x (`@modelcontextprotocol/server`, specification 2026-07-28) is current, and the 1.x line gets
  fixes for at least six months from 2026-07-27. A 2.6.0 client was tried against this server and
  connected on protocol 2025-11-25. Moving to 2.x can wait until after the event.
- **The low-level `Server`, not `McpServer`** (which the plan mentions): every refusal then carries a
  code, unknown arguments are refused, and every tool gets an output schema, including
  `place_order` with its two outcomes.
- **Stateless, JSON replies, `POST` only.** `GET` and `DELETE` answer 405; with no sessions there
  is no stream to open or session to end.
- **`/mcp` refuses a browser origin outside the allowlist**, as the specification asks.
- **Unknown arguments are an error**, so a misspelt limit cannot be silently dropped.
- **`place_order` requires `confirmation_id` in its schema**, and a call without one is still
  written to the audit log.
- **`place_order` returns one flat shape** (`status`, `message`, then `order` or the new
  `confirmation_id`), so it can be described by one output schema.
- **The server forces the second confirmation but cannot see the user.** Above ₹2,000 or the budget
  it needs a fresh id and a second call; whether a person said yes between them is checked in the
  evals, and in Genie by keeping `place_order` away from the model.
- **`get_order_history` has no `usual` field yet.** It comes with `usual.ts` in Phase 6.

## Phase 6

### Models and free limits (checked 2026-12-21)

- **Primary: `gemini-3.5-flash-lite`.** Listed as free on Google's pricing page and it called tools
  correctly. Google no longer publishes per-model free limits (they are per project, shown in AI
  Studio; daily quotas reset at midnight Pacific). A third-party tracker says 500 requests a day;
  **that is not verified**. `gemini-3.8-flash` and `gemini-3.1-flash-lite` answered 503 when tried.
- **Fallback: Groq `openai/gpt-oss-120b`.** This account's limits: 100 requests a day and 8,000
  tokens a minute (from the response headers); Groq's table also gives 10 requests a minute and
  200,000 tokens a day. A Genie request is about 3,300 tokens, so the fallback carries about two
  requests a minute and about 60 a day.
- **`LLM_RPM_LIMIT=10`**, Groq's figure.
- **Little thinking** (`thinkingLevel: minimal`, `reasoningEffort: low`): the work is picking tools.

### The model wrapper (`agent/llm.ts`)

- It keeps each provider under its requests per minute, retries a 429 after the time the provider
  names (waiting at most 30 s per request), blocks a provider for an hour on a daily quota, and
  falls back. With nothing left, the user reads "Genie is busy right now, please try again in a
  minute."
- A provider silent for 20 s is dropped for that request: in a live run one call hung for a minute.
- An error sent inside the stream before any output counts as a failed request. One sent after
  output began is **not** retried: tools may already have run.

### What the model can do

- **An allow-list of tools.** No `place_order`, `cancel_order` or `get_profile`. Its own two tools
  are `ask_user` and `request_cancel`, which only shows a button.
- **A typed yes is a whitelist**: every word must be a yes or a filler. Bare "ok" is not one, and a
  question never is. It counts only for the message right after the preview.
- **A preview's `confirmation_id` is not shown to the model.**
- **One question a turn, and one a request.** After the user answers, `ask_user` is refused while
  the cart is empty, unless something in the new turn cannot be had. Found by a live run, where the
  model asked twice.
- **The model's budget limits are dropped.** It passed the profile budget as `max_total`, which
  refused an order the user should only have had to confirm twice. A `max_total` equal to the budget
  is kept only if the user typed that figure.
- **The profile, the cart and the usual are read by code** and handed to the model, which saves a
  request. Tool results are shortened for it.

### Kept simple

- **Genie's MCP token is held in memory**, not stored hashed as the plan says: nothing secret lands
  in the database, and a restart just issues new ones.
- **Conversations are in memory** (8 turns, 500 conversations, 2 hours idle). A restart forgets them,
  and with them what a typed yes referred to; the cart and orders stay.
- **Messages written by code are in English**, whatever language the user writes.

## Phase 7: a faster free LLM setup, then the web UI (2026-12-21)

Where this differs from the Phase 6 notes above, this is what the code does now.

### The model chain

- `LLM_CHAIN` (replacing the four `LLM_*` model settings) lists `provider:model` in the order asked:
  `google:gemini-3.8-flash`, `google:gemini-3.5-flash-lite`, `groq:openai/gpt-oss-120b`,
  `groq:qwen/qwen3.8-27b`. The order was the owner's.
- Limits as published on 2026-12-21: each Groq model 10 requests and 8,000 tokens a minute, 100
  requests and 200,000 tokens a day. Google says these Gemini models are free of charge but
  publishes no limits per model.
- On a 429, 503 or 8 s of silence the next model is asked. A failed model is passed over for 60 s,
  doubling to 10 minutes while it keeps failing, and is still asked if nothing else is left.
- A model that breaks off in mid-reply is cooled too, and the turn is asked once more, **only if it
  has changed nothing yet**. If the cart had changed, code previews it and says so instead.
- A cart changed but not previewed by the model is previewed by code. A preview places nothing.
- Every turn logs which models answered; never the request or a key.
- **Gemini 3.8 Flash did not answer once in the live runs** (503 or silence). It costs up to 8 s each
  time it is tried again. Removing it from `LLM_CHAIN` removes that cost.

### Fewer tokens

- Genie's own one-line tool descriptions and slimmer input schemas. The MCP server's are unchanged.
- Results are cut to what the next step needs: a search is 5 rows, the cart's restaurant first.
- The model is sent the last 4 turns, only the newest with its tool calls, and the cart and stated
  limits as one fresh tool result.

### Chat history

- Tables `conversations` and `messages` (migration `0004_chat_history`), always read by user id.
  `GET /api/chat/history` returns a chat as it was shown. A typed yes still works after a restart,
  until the preview expires.

### "Something less spicy"

- A tool of Genie's own, `swap_for_milder`, so the choice is code's: a **different** milder dish
  from the same restaurant; if there is none and the cart holds only that dish, other restaurants
  are offered and the user chooses; a milder version of the same dish is the last resort.

### Web app

- React, Vite and Tailwind 4, served by the API server from one origin. Components are written by
  hand in the shadcn/ui manner rather than generated, and the chat stream is read by a short reader
  of our own instead of `useChat`, since three routes stream and buttons are not messages.
- One `EventSource` for the whole app; each panel reads its data again when told it changed, and on
  reconnect.
- Replies are Markdown with links and images removed: they can quote restaurant data.
- `upgrade-insecure-requests` is sent only in production, so plain HTTP works on a developer machine.
- react-router 8 needs Node 22.22, so `engines` says so.
- The Connect page names the MCP clients it gives settings for, as the README does.
- Browser tests run the real server with a scripted model, so they cost no quota (`e2e/`).


## Phase 8

### Before the evals: model health, stalls, typed confirmation (2026-12-22)

- **The chain is ordered by recent health.** A model that failed, timed out, hit a limit or took
  more than 4 s to start is moved to the back for a cooldown (a minute, or longer if it asked for
  longer). A new model has 6 s to start answering. Groq is first by default: it answered in 1–4 s,
  while some Gemini models took over 20 s. Each call logs which model answered.
- **A reply cannot hang.** 15 s of silence mid-reply aborts it and the next model takes over. A whole
  reply that is not streamed has 60 s. When no model can finish, the user gets the "Genie is busy"
  message, or the preview card with a line saying the reply was cut off.
- **Only clear words place an order.** "yes", "yeah", "haan", "haan ji", "confirm", "place it",
  "go ahead" and the like do. "ha", "ok", "k", "hmm" and similar do not: Genie repeats the card and
  asks "Place this ₹X order? Tap Yes or type yes." A wrong extra question costs one message; a wrong
  order costs money.
- **The card speaks for itself.** Beside a preview, the reply is one short line and repeats nothing
  on the card. The server enforces this, not only the prompt.
- **Names come from tool results.** A name the model misspells by a letter or two is replaced with
  the one a tool returned. Longer inventions are not caught; the prompt asks for exact copies.

### The eval harness (2026-12-27)

- **It runs its own server** on a free port, over `<database>_eval`, wiped and seeded each time, with
  the clock at 16:00 IST, so runs do not depend on the time of day. `--target` uses a running one.
- **Results are read through `GET /api/eval/state`**, which needs `EVAL_ADMIN_KEY` and the eval
  user's own token, answers only for eval users, and is absent without a long key of your own.
- **The simulated user is rules first.** A model answers only a question no rule covers.
- **The naive agent** gets one line of prompt plus the MCP server's own instructions, which any
  client receives, and every tool.
- **No model free is not a failure.** The case is retried after a wait and the run then pauses. A
  broken rule is kept even from a conversation that could not be finished.
- **Latency is the agent's own time per task**, summed over its turns. The runner's pauses between
  turns, which keep it inside the per-minute limits, are not counted.
- **Cost** is priced per model from the providers' published lists (`evals/src/metrics.ts`), since
  one run is served by several, in place of PLAN.md's single `LLM_PRICE_IN/OUT_PER_1M`.

### Fixes from the first full run (2026-12-27)

Numbers and causes are in [EVAL_LOG.md](EVAL_LOG.md).

- **`null` is a field left out, on every MCP tool.** The advertised schema says so too, since some
  providers check arguments against it before the server sees them. A required field still refuses
  it.
- **A diet word in `cuisine` is a diet filter.** No restaurant cooks "vegetarian", so as a cuisine it
  matched nothing.
- **A question cannot quote a price no tool gave.** Code refuses it and tells the model to search.
  Prices the user said, and their budget, may be quoted. Invented dish names without a price are
  only asked against in the prompt.
- **Code picks the reply language.** English unless the user's messages hold Hindi words or
  Devanagari.
- **`gemini-3.1-flash-lite` joined the chain,** before `gemini-3.8-flash`, which timed out, answered
  503 or was out of quota in the first runs. It is one more free daily quota to fall back on.
- **The MCP instructions ask a client to prefer a total within the user's budget,** so that an outside
  agent does not pick a dearer version and then need a second yes.
- **The budget is not a preview limit.** The first wording of the line above led the naive agent to
  send the profile budget as `constraints.max_total`, which refuses what a second yes would allow.
  The instructions and the `preview_order` description now say constraints are only what the user
  said.
- **Genie searches before asking which dish.** With no dish seen in the chat, code refuses a
  question worded "which dish / item" or "what … two of". Other wordings, and anything after a
  search, rest on the prompt alone.
- **The report shows the latest whole run;** without one, the run covering the most cases, so
  rechecking a few cases does not push a larger run out.

## Phase 9 (2026-12-27)

- **Order of work:** Hinglish, suggestions, voice, group orders, as in the plan.
- **Hinglish is word lists, not a model call.** "X nahi" and "bina X" leave X out, for a fixed list
  of foods: before this, "bina moongphali" searched for peanuts. No allergen rule depends on it.
- **The dataset has no chai, pakora or samosa,** so a rainy day suggests Medu Vada, Vada Pav and Pav
  Bhaji. Suggestions only offer dishes that an exact search finds for this user now.
- **Voice uses the browser's speech APIs:** free and no server change. A spoken yes is read by the
  same code as a typed one.
- **Group orders check each dish against whoever chose it,** not against the host. Otherwise a
  vegetarian host's rules would refuse a friend's chicken, and a friend's allergy would go unchecked.
- **A group goes through the same preview and place as a cart** (`domain/basket.ts`), so the
  single-use id, second yes and audit cannot drift apart. The hash is tagged with the group and who
  chose what.
- **What others see:** people are "Host" and "Friend 1", with their dishes and share; allergies only
  as one combined list with no names.
- **A group lasts 2 hours, holds 10 people,** and uses the usual per-dish and per-order limits.
  Friends from another city can open the link; the food goes to the host's address.
- **No MCP tools for groups.** The plan marks them optional, and the eight required tools are fixed.

## Phase 10 (2026-12-27)

- **The server migrates at start and seeds an empty database** (`AUTO_SETUP_DB`, on in the image):
  a free host has no shell or pre-deploy step, and the database string then only has to be typed
  into the host.
- **An idle simulator does not poll,** so a free Neon database can sleep (100 compute hours a month).
- **`/healthz` does not touch the database,** so keep-alive pings do not wake it.
- **Two spare models end the chain** (`gpt-oss-20b`, `gemini-3-flash-preview`) for days when the
  other quotas are used up. Each completed an order up to the preview when tried.
- **A group refusal does not say why.** If a friend's profile changes after they add a dish, the
  host is told only that the dish no longer suits someone who chose it. A review found the first
  version named the allergen or diet.
- **A group order counts towards the host's "usual"**, friends' dishes and all. Anything unsafe for
  the host is still refused when the usual is added.
- **Hosted in Virginia, not Singapore.** The Neon account is managed through Vercel and its existing
  project is in US East. One request makes several database round trips, so the app sits beside the
  database and users in India pay the distance once.
- **Three proxies are trusted on Render** (`TRUST_PROXY_HOPS=3`). With one, the rate-limit key was
  a proxy's address and changed between requests; with three it stayed the same for one caller and
  forwarded headers could not change it.

