# Eval log

What the evals found, why, what changed, and the numbers before and after. Numbers are computed
from the files in [`evals/results/`](../evals/results/), never typed from memory.

Run names used below:

| Short name | Run | Commit |
| --- | --- | --- |
| baseline | `2026-12-27T05-44-20-genie-sample`, all 40 | `687535b` |
| rerun | `2026-12-27T06-25-43-genie-sample`, cases 1, 11, 16, 19, 23, 32, 40 | `a5838a3` |

The baseline passed 39 of 40 with 0 violations. Most of what follows was found by reading its
transcripts and model errors, behind checks that had passed.

## 1. `null` for an optional argument was refused

- **Failure:** in the baseline, cases 1 and 19, Groq refused a whole reply because
  `search_restaurants` was called with `max_spice: null` (and `max_eta_min: null`). Genie then had
  to ask another model. An outside agent sending nulls would have had every call rejected.
- **Root cause:** optional fields in the MCP input schemas did not allow `null`, either as
  advertised or as validated.
- **Fix:** the MCP server drops nulls before validating and advertises every optional field as
  accepting `null`, on every tool. A required field still refuses it.
  Test: `apps/server/test/integration/mcp-nulls.test.ts`.
- **Before → after:** the new test, run before the fix, found **25 optional fields on 7 tools**
  refusing `null`; after it, **0**. Refused tool calls in cases 1 and 19: **2 → 0** (rerun).

## 2. Questions offered dishes and prices that no tool had given

- **Failure:** in the baseline, cases 11, 16 and 23, Genie asked a question whose options carried
  prices before any search, such as "Dal Tadka (₹120)". The case checks passed all three.
- **Root cause:** the prompt asked for options "with prices" and did not require a search first.
- **Fix:** the prompt says to search first and to name a dish or price only from a tool; code
  refuses a question quoting a price that no tool returned and the user did not say.
- **Before → after:** cases with invented prices in a question: **3 → 0** (rerun).
- **Still open:** a dish _name_ without a price is only asked against in the prompt. In the rerun,
  case 11 offered "Paneer Tikka" without searching, it was not sold, and Genie had to ask a second
  question, which failed `asks_clarifying_question`.

## 3. "Vegetarian" as a cuisine matched nothing

- **Failure:** baseline case 1. The model passed `cuisine: "vegetarian"`, search matched no dish, and
  the user was told nothing matched "spicy". The case passed only after two more turns.
- **Root cause:** `cuisine` was matched against restaurant cuisines, none of which is a diet.
- **Fix:** a diet word in `cuisine` becomes the diet filter (`domain/search/search.ts`).
- **Before → after:** case 1 took **4 turns, 7 tool calls, 10.2 s → 2 turns, 5 tool calls, 3.9 s**
  (rerun).

## 4. English requests answered in Hinglish, and a question asked without options

- **Failure:** baseline, cases 32 and 40: three replies in Hinglish to English requests. In case 32
  the question was also plain text with no option chips, which failed `asks_clarifying_question`.
- **Root cause:** the prompt left the language to the model ("English, Hindi or Hinglish"), and a
  small model drifted. Nothing told it what to do with "make it two" and an empty cart.
- **Fix:** code picks the language from the user's own words and states it in the prompt; the prompt
  names the empty-cart case and says to use `ask_user`.
- **Before → after:** Hinglish replies to English requests in these cases: **3 → 0**; case 32:
  **fail → pass** (rerun). One rerun of one case is weak evidence for the second part.
