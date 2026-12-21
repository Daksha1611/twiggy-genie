# Data notes

**Status (2026-12-21): not inspected.** The challenge files are not yet in `data/`, so nothing about
the dataset has been observed. No field names or formats are recorded here until the files are read.

## Needed

- Restaurants and dishes, JSON and CSV, in `data/` (left untouched).
- The 40 sample user intents, in `data/` or `evals/intents/`.

## To record on inspection

- Every field of restaurants and dishes: type, value range, null or missing count.
- Enums (diet, cuisine and so on) and the list of cities.
- Allergen tokens, and any the planned synonym map does not cover.
- Spice scale.
- Whether opening hours exist.
- Whether location is latitude/longitude or area names.
- Differences between the JSON and CSV copies.
- Restaurant or dish text that looks like injected instructions.
- Intent file format and expected-outcome fields.
