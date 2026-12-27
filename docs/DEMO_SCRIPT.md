# Demo video and walkthrough

Aim for 3 to 4 minutes. Record between about 11:00 and 22:00 IST, when most restaurants are open.
Open the live site a few minutes early so it is awake. Use a fresh account.

**The chat uses free model quota.** Rehearse with MCP and the group page, which use none, and keep
chat for the take.

## Scenes

| # | Show | Do or say | Point to make |
|---|---|---|---|
| 1 | Sign up and profile | Bengaluru, vegetarian, peanut allergy, budget ₹500 | Rules are set once and enforced everywhere |
| 2 | Chat | "Something spicy and veg under 300" | Streaming, tool calls you can open, safety receipt, Yes button |
| 3 | Edit, then say yes | "Make it two" → a total above ₹500 → Yes, then the second yes | Multi-turn; the server asks twice |
| 4 | Orders page | Watch the status move; cancel one | Live tracking |
| 5 | Ask for something unsafe | "Add the Lemon Rice from Sweet Corner 85" | Refused by the server: peanut |
| 6 | Voice and Hinglish | Mic: "kuch teekha, moongphali nahi" | Bonus: voice, Hinglish |
| 7 | Group | Start a group; join from a private window as a non-vegetarian; add dishes on both | Each person's rules; host alone confirms |
| 8 | MCP Inspector on the live `/mcp` | `add_to_cart` with `D2103`, then `place_order` with a made-up id | An outside agent gets the same refusals |
| 9 | Evals page | The table | Measured, including what failed |

## Walkthrough answers

**Why does the confirmation id live in code?**
Any model, ours or an outside one, can hallucinate, be prompt-injected or skip a step. A prompt only
lowers the chance of a bad order; code makes it impossible. The id is random, single-use, expires
after 5 minutes, belongs to one user, is tied to a hash of the exact cart, total and address, and is
consumed in the same transaction that creates the order. A large order needs a second id the server
issues. Genie's model does not even have `place_order`: only the human's yes triggers it.

**How does the agent decide to ask or act?**
It fills details from the request, then the profile, then order history. It acts when there is a
food signal and the limits can be met. It asks one question, with options, only in four cases (no
signal and no history, unclear party size, conflicting limits, an ambiguous reference), because a
question costs the user a turn. One per turn is enforced in code, and the eval checks it.

**One eval failure and what changed.**
The model sometimes sent `max_spice: null`. Our own input schemas refused it, so whole replies were
rejected, and any outside agent sending nulls would have had every call refused. The fix drops nulls
before validating and advertises each optional field as nullable, on every tool. The new test found
25 optional fields on 7 tools refusing null before the fix and 0 after; refused calls in the two
affected eval cases went from 2 to 0. All 40 baseline cases had "passed" around it: it was found by
reading the model errors, not the score. Details: [EVAL_LOG.md](EVAL_LOG.md) entry 1.

**Another worth telling:** adding "keep within the budget" to the tool instructions made the generic
agent send the profile budget as a hard limit (16 of 39 previews), and an office order of 10 became
one dish. It was our own regression, caught by the eval (entry 5).
