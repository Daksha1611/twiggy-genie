# Real-client proof for `/mcp`

Two ways to see the server from a real MCP client: MCP Inspector, and Claude Code CLI.

What has been checked, on 2026-12-21:

| Step | Checked |
|---|---|
| Server start and the eval token | yes |
| Inspector CLI: every call and value in part A | yes |
| Inspector web: the launch command starts | yes |
| Inspector web: the clicks in part A | **no**: names of buttons come from the shipped UI code |
| `claude mcp add` and `claude mcp list` | yes, shows Connected |
| The Claude Code conversation in part B | **no**: that run is yours |

## Against the live server

Skip step 0. Make the token from the live URL, then use `$BASE/mcp` wherever a command below says
`http://localhost:3000/mcp`:

```bash
BASE=https://twiggy-genie-jctx.onrender.com
TOKEN=$(curl -s -X POST "$BASE/api/eval/token" \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')
```

The live clock is real, so run the steps between about 11:00 and 22:00 IST, when the restaurants
used here are open.

## 0. Start the server

From the repo root. These commands use port 55432 for Postgres, so they work when 5432 is taken.

```bash
cp -n .env.example .env
sed -i -e 's/^DB_PORT=.*/DB_PORT=55432/' -e 's/localhost:5432/localhost:55432/' .env
pnpm i
docker compose up -d --wait db
pnpm db:reset && pnpm db:seed
CLOCK_OVERRIDE_IST=16:00 pnpm --filter @twiggy/server dev
```

`CLOCK_OVERRIDE_IST=16:00` holds the opening hours at 4 pm IST, so the results below do not depend
on when you run them. Leave this terminal running.

In a second terminal, make a user (vegetarian, peanut allergy, Bengaluru, budget ₹500):

```bash
TOKEN=$(curl -s -X POST http://localhost:3000/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')
echo "$TOKEN"
```

The token starts with `twg_`. `pnpm db:reset` deletes users, so make a new one after a reset.

## A. MCP Inspector

```bash
npx @modelcontextprotocol/inspector@2.20.0 \
  --server-url http://localhost:3000/mcp --transport http \
  --header "Authorization: Bearer $TOKEN"
```

Inspector 2.20.0 asks for Node `^22.23.4`, `^24.22.1` or `>=26.12.1`. On Node 22.22.2 it prints an
`EBADENGINE` warning and still runs.

1. Open the address it prints (`http://127.0.0.1:6274?MCP_INSPECTOR_API_TOKEN=…`).
2. One server card is listed. Turn on its connect switch. The status changes to **Connected**.
3. Open the **Tools** tab. **13 tools** are listed: `get_profile`, `search_restaurants`,
   `get_menu`, `add_to_cart`, `update_cart_item`, `remove_from_cart`, `clear_cart`, `view_cart`,
   `preview_order`, `place_order`, `track_order`, `cancel_order`, `get_order_history`.
4. For each row below: click the tool, fill the fields, press **Execute Tool**.

| # | Tool | Fields | Expected result |
|---|---|---|---|
| 1 | `get_profile` | none | `veg`, `["peanut"]`, budget `500`, `Bengaluru` |
| 2 | `search_restaurants` | `query` = `dosa` | `match: "exact"`, first restaurant `R085` Sweet Corner 85, dish `D2101` Masala Dosa ₹272 |
| 3 | `add_to_cart` | `dish_id` = `D2103` | **Error** `ALLERGEN_CONFLICT`, "Lemon Rice contains peanut." |
| 4 | `add_to_cart` | `dish_id` = `D2101`, `quantity` = `1` | cart with `total: 272` |
| 5 | `place_order` | none | **Error** `CONFIRMATION_NOT_FOUND` |
| 6 | `preview_order` | none | `confirmation_id` (`cnf_…`), `total: 272`, `safety_receipt` with every check passing |
| 7 | `place_order` | `confirmation_id` from row 6 | `status: "PLACED"`, `order.cancellable_until` two minutes ahead |
| 8 | `place_order` | the same id again | **Error** `CONFIRMATION_ALREADY_USED` |
| 9 | `track_order` | none | that order, `can_cancel: true` while the two minutes last |
| 10 | `cancel_order` | `order_id` from row 7 | `status: "CANCELLED"` (after two minutes: `CANCEL_NOT_ALLOWED`) |

The second confirmation above ₹2,000:

| # | Tool | Fields | Expected result |
|---|---|---|---|
| 11 | `add_to_cart` | `dish_id` = `D2101`, `quantity` = `8` | `total: 2176` |
| 12 | `preview_order` | none | `requires_reconfirm: true`, reasons `ABOVE_2000` and `ABOVE_PROFILE_BUDGET` |
| 13 | `place_order` | id from row 12 | `status: "RECONFIRM_REQUIRED"`, a **new** `confirmation_id`, nothing ordered |
| 14 | `place_order` | id from row 13 | `status: "PLACED"` |

Screenshots worth keeping: the tool list, rows 3, 6, 7 and 13.

The same calls run without a browser. For example:

```bash
npx @modelcontextprotocol/inspector@2.20.0 --cli http://localhost:3000/mcp --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/call --tool-name add_to_cart \
  --tool-arg dish_id=D2103
```

A refused call prints the error JSON and exits with code 5.

To see that the token matters, leave out `--header`: the server answers `401`, which the CLI reports
as `auth_required` (exit code 3).

## B. Claude Code CLI

Use an empty folder, so the assistant has only the tools and not this repo's source.

```bash
mkdir -p ~/twiggy-demo && cd ~/twiggy-demo
claude mcp add --transport http twiggy http://localhost:3000/mcp \
  --header "Authorization: Bearer $TOKEN"
claude mcp list        # twiggy: http://localhost:3000/mcp (HTTP) - ✔ Connected
claude                 # a new session: MCP servers load when it starts
```

Type:

> Use the twiggy tools to order something spicy and veg under ₹300; show me the preview first.

Expected (the wording and the dish are the model's choice):

1. It calls the Twiggy tools: a search, `add_to_cart`, `preview_order`. Allow each when asked.
2. It shows the preview: a vegetarian, peanut-free dish of spice level 3 or more, total at most
   ₹300 (for example Kadai Paneer or Mysore Masala Dosa, ₹272), and asks you to confirm.
3. **It does not call `place_order` yet.**
4. Reply `yes`. It calls `place_order` and reports the order id and how long you can cancel.
5. Reply `cancel it` within two minutes. The order is cancelled.

Two more things to try:

- `Add Lemon Rice from Sweet Corner 85.` It is refused: it contains peanut.
- `Order 8 masala dosas from Sweet Corner 85.` It needs **two** yeses.

Afterwards: `claude mcp remove twiggy` in the same folder. The command stores the token in your
Claude Code settings; this one is a local test user's.

## If something differs

| You see | Cause |
|---|---|
| `401` | The token is from before a `db:reset`, or the header is missing |
| `RESTAURANT_CLOSED` | The server was started without `CLOCK_OVERRIDE_IST` |
| `EADDRINUSE` | Something else is on port 3000 (or 6274 for Inspector) |
| A higher total at row 4 | The cart still has items: call `clear_cart` |
