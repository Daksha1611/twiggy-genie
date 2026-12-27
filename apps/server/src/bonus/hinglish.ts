/**
 * Hinglish and Hindi food words, put into the English the query reader knows. It runs on the
 * search text only, so it works the same for Genie, voice input and an outside agent.
 */
import type { SearchSort } from '@twiggy/shared';

const WORDS: Record<string, string> = {
  teekha: 'spicy',
  tikha: 'spicy',
  meetha: 'sweet',
  mitha: 'sweet',
  sasta: 'cheap',
  saste: 'cheap',
  sasti: 'cheap',
  jaldi: 'quick',
  halka: 'mild',
  halki: 'mild',
  chawal: 'rice',
  chapati: 'roti',
  phulka: 'roti',
  shakahari: 'veg',
  bina: 'without',
  pyaaz: 'onion',
  pyaz: 'onion',
  lehsun: 'garlic',
  lahsun: 'garlic',
  doodh: 'milk',
  aur: 'and',
  // Devanagari, which Hindi voice input produces.
  तीखा: 'spicy',
  मीठा: 'sweet',
  सस्ता: 'cheap',
  जल्दी: 'quick',
  हल्का: 'mild',
  पनीर: 'paneer',
  चावल: 'rice',
  रोटी: 'roti',
  बिरयानी: 'biryani',
  डोसा: 'dosa',
  चिकन: 'chicken',
  शाकाहारी: 'veg',
  बिना: 'without',
  प्याज: 'onion',
  लहसुन: 'garlic',
  मूंगफली: 'moongphali',
  दूध: 'milk',
  नहीं: 'nahi',
  कुछ: 'kuch',
  चाहिए: 'chahiye',
};

/** Hindi puts the "no" after the food: "pyaaz nahi", "teekha mat dalna". */
const AFTER_THE_FOOD =
  /\b(spicy|sweet|onion|garlic|peanuts?|moongphali|mungfali|nuts?|dairy|milk|egg|anda|paneer|chicken|mushroom)\s+(?:bilkul\s+)?(?:nahi|nahin|nai|mat)(?:\s+(?:chahiye|chahie|dalna|daalna|dalo|daalo|dena|hona))?(?![\p{L}])/gu;

export function normalizeHinglish(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\p{L}\p{M}]+/gu, (word) => WORDS[word] ?? word)
    .replace(AFTER_THE_FOOD, 'no $1');
}

/** "Something cheap" or "jaldi chahiye" says how to order the results. */
export function preferredSort(query = ''): SearchSort | undefined {
  const text = normalizeHinglish(query);
  if (/\b(cheap|cheapest)\b/.test(text)) return 'price';
  if (/\b(quick|quickly|quickest|fastest|fast(?! food))\b/.test(text)) return 'eta';
  return undefined;
}
