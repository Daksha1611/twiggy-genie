/** Reading food words: spelling variants, Hindi names, typos and what a word asks for. */

/** Applied before splitting, so two spellings of one dish become the same words. */
const PHRASES: [RegExp, string][] = [
  [/\bras\s+malai\b/g, 'rasmalai'],
  [/\bras\s+gul+a\b/g, 'rasgulla'],
  [/\bgulab\s*ja+mu+n\b/g, 'gulab jamun'],
  [/\bcheese\s+cake\b/g, 'cheesecake'],
  [/\bice[\s-]*cream\b/g, 'icecream'],
  [/\bfriedrice\b/g, 'fried rice'],
  [/\bnon[\s-]*veg(etarian)?\b/g, 'nonveg'],
  [/\bkam\s+(teekha|tikha|spicy)\b/g, 'mild'],
  [/\b(not|nothing|no|less|without)\s+((too|very|so)\s+)?(spicy|spice|teekha|tikha)\b/g, 'mild'],
  // Here "sweet" is part of a savoury name, not a request for dessert.
  [/\bsweet\s*(and|n|&)\s*sour\b/g, 'sweetsour'],
  [/\bsweet\s+(corn|potato|lime|lassi|chilli)\b/g, 'sweet$1'],
];

const ALIASES: Record<string, string> = {
  biriyani: 'biryani',
  biriani: 'biryani',
  briyani: 'biryani',
  biryaani: 'biryani',
  panir: 'paneer',
  panner: 'paneer',
  paner: 'paneer',
  chiken: 'chicken',
  chikken: 'chicken',
  murgh: 'chicken',
  murg: 'chicken',
  anda: 'egg',
  ande: 'egg',
  chawal: 'rice',
  jhinga: 'prawn',
  machli: 'fish',
  gosht: 'mutton',
};

/** "brownies" is a brownie, not a "browny"; fries are not a fry. */
const KEEP_IE = new Set(['brownies', 'cookies', 'smoothies']);

export function singular(word: string): string {
  if (word === 'fries' || word.length <= 3 || !word.endsWith('s') || word.endsWith('ss')) {
    return word;
  }
  if (word.endsWith('ies') && !KEEP_IE.has(word)) return `${word.slice(0, -3)}y`;
  return word.slice(0, -1);
}

/** Lower-case words and numbers, spellings and plurals made alike. */
export function tokenize(text: string): string[] {
  let normal = text.normalize('NFKC').toLowerCase();
  for (const [pattern, replacement] of PHRASES) normal = normal.replace(pattern, replacement);
  return (normal.match(/[\p{L}\p{M}]+|\p{N}+/gu) ?? []).map((word) => {
    const one = singular(word);
    return ALIASES[word] ?? ALIASES[one] ?? one;
  });
}

/** Edits (insert, delete, change, swap neighbours) between two short words. */
function distance(a: string, b: string): number {
  let before: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, before[j - 2]! + 1);
      }
      current.push(best);
    }
    before = previous;
    previous = current;
  }
  return previous[b.length]!;
}

const EXACT_ONLY = new Set(['fried', 'fries']);

/**
 * The same word, allowing for a typo. Short words must be exact, and the first letter must agree,
 * so that "rice" is never read from "nice".
 */
export function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  // Real words one letter apart.
  if (EXACT_ONLY.has(a) || EXACT_ONLY.has(b)) return false;
  const shorter = Math.min(a.length, b.length);
  if (shorter < 4 || a[0] !== b[0]) return false;
  const allowed = Math.max(a.length, b.length) >= 8 ? 2 : 1;
  return Math.abs(a.length - b.length) <= allowed && distance(a, b) <= allowed;
}

const set = (words: string) => new Set(tokenize(words));

/** Words that ask for nothing in particular. */
export const STOP_WORDS = set(
  `a an the some any this that these those is are am be it i we you me my our us your
   get want need would like love order ordering bring give send deliver delivery arrive arriving
   please pls thanks hi hey can could will something anything food dish item meal plate portion
   lunch dinner breakfast supper snack nice good tasty yummy best popular light healthy-ish
   for two three four five six seven eight nine ten one person people office team family friends
   and or with of in on at to from by so very really just also extra
   whatever they them their he she recommend recommended recommendation suggest
   near here today tonight now quick quickly fast soon cheap
   without no under below less than within max budget rs rupees inr minutes min mins
   allergic allergy allergies free intolerant intolerance
   have has had m s ve im not dont
   problem worry worries rush hurry issue feel
   kuch chahiye chahie khana khaana mujhe hume do ek teen wala wali hai ho lao mangao jaldi sasta
   cheapest quickest fastest nahi nahin na bhi thoda mat`,
);

export const SPICY_WORDS = set('spicy teekha teekhi tikha tikhi chatpata spicey');
export const MILD_WORDS = set('mild');
export const DESSERT_WORDS = set('dessert desert sweet meetha mitha meethi mithai');
export const VEG_WORDS = set('veg vegetarian');

/** Words in a dish name that are worth matching but never required. */
export const OPTIONAL_WORDS = set('dum hyderabadi special combo large regular style classic');

/** Dish names that are desserts wherever they are sold. Written as tokens. */
export const DESSERT_NAMES =
  /\b(gulab jamun|rasmalai|rasgulla|kulfi|halwa|kheer|brownie|icecream|payasam|jalebi|cheesecake|custard|chikki|ladoo|laddu|barfi|burfi|peda|sandesh|rabri|falooda|pudding|mousse|sundae|cake|pastry|donut|doughnut|gelato|sorbet|waffle|sheera|kesari|shrikhand|basundi|phirni|modak|mysore pak|qubani ka meetha|double ka meetha)\b/;
export const RICE_NAMES = /\b(rice|biryani|pulao|pulav|khichdi)\b/;
export const CURRY_NAMES =
  /\b(curry|makhani|butter masala|butter chicken|kadai|rogan josh|chettinad|korma|crab masala)\b/;
