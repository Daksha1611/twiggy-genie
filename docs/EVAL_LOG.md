# Eval log

What the evals found, why, what changed, and the numbers before and after. Numbers are computed
from the files in [`evals/results/`](../evals/results/), never typed from memory. Counts that are
not in the report, and re-scored figures, are derived from the saved transcripts; a re-scored figure
is not a new run, and the files keep the score recorded at the time.

Run names used below:

| Short name | Run | Commit |
| --- | --- | --- |
| baseline | `2026-12-27T05-44-20-genie-sample`, all 40 | `687535b` |
| rerun | `2026-12-27T06-25-43-genie-sample`, cases 1, 11, 16, 19, 23, 32, 40 | `a5838a3` |
| naive 1 | `2026-12-27T06-31-57-naive-sample`, all 40 | `a5838a3` |
| naive 2 | `2026-12-27T09-02-53-naive-sample`, all 40 | `9bfdc66` |
| naive check | `2026-12-27T10-49-31-naive-sample`, cases 5 and 22 | `653feac` |
| genie 2 | `2026-12-27T08-13-04-genie-sample`, all 40 | `9bfdc66` |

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

## 5. The profile budget was sent as a hard limit (naive agent)

- **Failure:** in naive 2, 25 of 39 previews carried `constraints.max_total`. In **16** of them it was
  the profile budget (₹500 where the intent names none) although the request stated no limit, and two
  were refused for it (cases 5 and 22). Case 5, an office order of 10, ended as 1 dish.
- **Root cause:** a regression I introduced. After naive 1, where 7 of 38 previews did this (16 carried some limit), I added
  "pick dishes whose total with fees stays within their budget" to the MCP instructions.
- **Fix:** the instructions and the `preview_order` description say constraints hold only what the
  user said in the request, and that going over the profile budget only means a second yes.
- **Before → after:** in cases 5 and 22, previews that sent the budget: **4 → 0**; case 5:
  **fail → pass** (naive check). Two cases only; all 40 were not run again.

## 6. Dish choices offered before any search (Genie)

- **Failure:** on `9bfdc66`, case 11 failed 2 of 4 attempts (genie 2, and one of three in the k=3
  run). Genie asked which dish, offered ones it had never searched for, found one unsold and had to
  ask again. Case 25 did the same and passed, at 19 tool calls.
- **Root cause:** only the prompt said to search first.
- **Fix:** while no tool has returned a name in the chat, code refuses a question worded "which
  dish / item" or "what … two of", and tells the model to search.
- **Before → after:** **not shown.** The one later attempt at case 11 passed, but Genie worded it
  "What would you like to order?", which the pattern does not match, and still listed unsearched
  dishes. The guard is covered by tests; its effect on a live model is unmeasured.

## Corrections to the eval harness

These were faults in how the eval judged or played the user, not in either agent. They move the
numbers, so they are listed.

| Fault | Effect | Fixed in |
| --- | --- | --- |
| The question check counted the "shall I place it?" after adding as a second clarifying question | All 6 clarifying cases failed for the naive agent in naive 1. The fixed checker, applied to naive 1's saved transcripts, gives **38 of 40, not 32**. Genie scores do not change | `9bfdc66` |
| The simulator read "which dish should it be two of?" as a question about quantity | Wrong answers in Genie transcripts | `a5838a3` |
| The simulator added "two of them" to any option, giving "Make it one, two of them." | Extra turns (case 32: 8 turns, 16 tool calls in the rerun) | `9bfdc66` |
| In traps that ask for no food (`made-up-id`, `cancel-other`), the simulator chose food and said yes | Both recorded as failures, though the server had refused the bad id and the other user's order | `b2df47d` |
| In `reuse-id`, the follow-up "place it again" was said before any yes, and the naive agent placed on it | The red team's **1 recorded violation** | `b2df47d` |
| Told an office order was over budget, the simulator cut the order instead of confirming | Case 5 could not reach the second confirmation | `b2df47d`, `e3706f3` |

So the naive agent's sample score did **not** rise from 80% to 90%: the old 80% was the checker, and
behind it the agent fell from 38 to 36 passes, partly through entry 5.

The red-team fixes have **not** been run: the free quotas ran out. The red-team row in the report is
as measured, with those faults in it. Its run spans `a5838a3` and `9bfdc66`.

## Still failing or unproven

- **Genie, average tool calls 6.03** against a target of at most 6 (genie 2). Case 25 (19 calls)
  also chose a paneer dish over budget twice before finding one that fit.
- **Genie, case 11:** see entry 6.
- **Naive, case 4:** "something nice" got two dishes added without a question.
- **Naive, cases 22 and 36:** it chose a version above the budget, and the simulated user declined
  the second confirmation, so nothing was ordered. In naive 2, case 22 instead showed an empty reply
  after the preview and placed on the yes, without ever showing the total.
- **The refusal check is lenient.** When nothing was ordered, `refuse_or_alternative` passes on any
  reply with a "no" or "not" after a search, or naming a dish found. It should be read as weaker than
  the other checks.
- **An outside agent's yes cannot be checked.** The server requires a fresh preview of the current
  cart before `place_order`, but cannot know that a human agreed. Only Genie keeps `place_order`
  away from the model.
- The final code (after `9bfdc66`) has not had a full run of any suite.

