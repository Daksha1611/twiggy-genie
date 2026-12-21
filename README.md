# Twiggy Genie

A food-ordering backend with a remote MCP server and a chat app, built for a hackathon. The full
guide comes with deployment; `PLAN` phases and their status are in
[`docs/PROGRESS.md`](docs/PROGRESS.md).

## Run it locally

```
cp .env.example .env    # set DB_PORT and both URLs if 5432 is taken
docker compose up -d --wait db
pnpm i
pnpm db:reset && pnpm db:seed
pnpm test
```

## Get a test token

With `ENABLE_EVAL_TOKEN=true`:

```
curl -X POST http://localhost:3000/api/eval/token -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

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
