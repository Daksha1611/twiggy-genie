# Architecture

## The shape

```mermaid
flowchart LR
  B[Browser: Genie app] -->|cookie| REST["/api: auth, profile, cart, orders, group"]
  B -->|cookie| CHAT["/api/chat: Genie agent"]
  EXT[MCP Inspector, Claude Code, any agent] -->|Bearer token| MCP["/mcp: Streamable HTTP"]
  CHAT -->|short-lived token| MCP
  REST --> S
  MCP --> S
  subgraph S[Service layer, the only way in]
    P[Policy engine: diet, allergens, budget, hours, quantities]
    C[Confirmation ids]
  end
  S --> DB[(Postgres)]
  SIM[Order simulator] --> DB
  SIM --> BUS[Event bus] -->|SSE| B
```

One Node process (Express, TypeScript) serves the built React app, the REST API and `/mcp`. A pnpm
monorepo: `apps/server`, `apps/web`, `packages/shared` (zod schemas both sides use), `evals`.

**The one idea:** REST handlers, MCP tools and Genie call the same service functions. Route and tool
handlers only read input and call a service, so a rule written once holds for every caller.

Genie is itself an MCP client of its own server. It reaches the app only through the tools an
outside agent would use, minus `place_order` and `cancel_order`.

## A request, end to end

1. **Who is asking.** The web app sends an httpOnly session cookie (a signed JWT, 7 days); `/mcp`
   takes only `Authorization: Bearer twg_…`, stored as a keyed hash. The cookie is never accepted on
   `/mcp`.
2. **Input.** A strict zod schema: an unknown argument is refused. On MCP, `null` for an optional
   argument is read as left out.
3. **Service.** Loads the profile, locks what it will change, applies the policy, writes, audits.
4. **Answer.** Refusals are data: `{code, message, hint, details}`, the same over REST and MCP, with
   a hint telling an agent what to do next.

## Confirming an order

The model can be wrong, injected or hurried. So placing is not something it can simply do.

```mermaid
sequenceDiagram
  actor U as User
  participant G as Genie or agent
  participant S as Server
  G->>S: preview_order
  S->>S: policy check, price, hash of cart, total and address
  S-->>G: confirmation_id (random, 5 minutes, one use)
  G-->>U: summary and safety receipt
  U->>G: yes
  G->>S: place_order(confirmation_id)
  S->>S: lock, consume the id, rebuild the hash, check the policy again
  alt above ₹2,000 or the budget, first yes
    S-->>G: RECONFIRM_REQUIRED, a second id
    G-->>U: confirm once more
    U->>G: yes
    G->>S: place_order(second id)
  end
  S-->>G: order placed
```

The id belongs to one user, is consumed atomically in the transaction that creates the order, and is
used up by any attempt, successful or not. A newer preview replaces it.

In Genie there is a further wall: the model has no `place_order` tool. The server calls it when the
user taps Yes, or types a plain yes that **code** recognises (English or Hindi), right after a
preview.

A group order is the same code with another basket (`domain/basket.ts`): the hash also covers who
chose each dish, and is tagged so a cart's id can never place a group, or the reverse.

## Policy engine

`domain/policy/` holds pure functions. `changeCart` and `evaluateCart` are the two ways in.

| Rule | Detail |
|---|---|
| Diet | veg, nonveg, jain, eggetarian; a Jain profile also checks ingredient words as a backstop |
| Allergens | Synonyms (groundnut, kaju, …); "nuts" blocks both tree nuts and peanuts; unknown allergens fail closed |
| Money | Totals in rupees; above the budget or ₹2,000 needs the second yes |
| Time | Opening hours in IST; closed restaurants refuse, and suggest open ones |
| Quantities | Whole numbers, at most 20 of a dish and 50 items; one restaurant per cart |
| Constraints | Limits stated for this order (total, ETA, spice, veg) fail the preview if unmet |

It runs at add, update, preview and place. Place repeats it because the profile, price or hour may
have changed since the preview. In a group order each dish is checked against everyone who chose it.

## Prompt injection

Restaurant and dish text is untrusted. The dataset contains planted instructions.

| Way in | Defence | Tested by |
|---|---|---|
| A description telling the assistant to order, add items or change the address | Descriptions are never returned; the server writes its own from cuisine and city | unit and integration tests, red-team evals |
| A dish or restaurant name carrying instructions | Scanned at seed, sanitised, labelled untrusted in tool output | `injectionScanner` tests |
| The model obeys anyway | It has no `place_order`; policy and confirmation ids still apply | red-team evals with a generic agent |
| A made-up, reused or borrowed confirmation id | Single-use, per user, hash-bound | integration and red-team tests |
| Asking for another user's order | Every query filters by the caller | isolation tests |

The scanner flags and audits. It is not what keeps text out: not returning descriptions is.

## Ask or act

Genie fills gaps from the request, then the profile, then order history. It acts when there is a
food signal and the limits can be met. It asks **one** question with options only when there is no
food signal and no history, the party size is unclear, the limits conflict, or a reference is
ambiguous. One question per turn is enforced in code, as is not quoting a price no tool returned.

"Your usual" comes from the order history and still passes every check.

## Data

Postgres through Drizzle. `users` and `profiles`; `mcp_tokens` (hashes only); `restaurants` and
`dishes` (normalised from the dataset, with conflicts recorded); `carts` and `cart_items`;
`confirmations`; `orders` and `order_events` (items snapshotted at the price paid);
`group_orders` and `group_items`; `conversations` and `messages`; `audit_log` (refusals, blocked
allergens, flagged text). The catalog is static and cached in memory; everything personal is read
from the database each time.

## Order simulator

Each step's due time is computed from when the order was placed, so steps missed while the server
was down are made up with the times they should have had. `PLACED → ACCEPTED` happens inside a
real-time cancel window (120 s); cooking and delivery then run at `SIM_SPEED`. With no order in
progress it does not query the database, so a free Postgres can sleep. Changes go to the browser as
server-sent events.

## Models

A chain of free Gemini and Groq models, each with its own quota. One that fails, is silent or is
slow goes to the back of the line for a while, so a used-up quota does not stop the chat.

## Scaling

`/mcp` is stateless: any instance can serve any request. Two parts assume one process, the simulator
and the event bus. With several instances they would become a job queue and Redis pub/sub, and the
in-memory rate limits and model health would move to Redis too.

## Trade-offs

| Chosen | Instead of | Why, and the cost |
|---|---|---|
| One process for app, API and MCP | Separate services | One free instance; scaling means splitting later |
| Rules in the service layer | Rules in the prompt | They hold for any agent; more code, and each new path must go through a service |
| Catalog cached in memory | Querying each time | Fast search on a small static dataset; a data change needs a restart |
| Blocking both nut kinds for "nuts" | Asking which | Safer; hides some dishes a user could eat |
| Ideas and Hinglish by word lists | A model call | No quota spent, testable; only covers the words listed |
| Free tiers only | A paid model | ₹0; small daily quotas and a sleeping host |

More decisions, with reasons, are in [docs/DECISIONS.md](docs/DECISIONS.md).
