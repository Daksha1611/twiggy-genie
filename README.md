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
