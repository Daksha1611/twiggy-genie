/**
 * Whether a typed message is a plain yes. Decided by code, never by a model.
 *
 * It works from a list of what may appear, not of what may not: every word has to belong to a yes
 * or be politeness. So "no", "nahi", "wait, change it", "yes but add a coke" and anything else
 * unforeseen are all "not a yes", and go to the model as an ordinary message.
 */
export type ConfirmAction = 'order' | 'cancel';

const YES = [
  'yes',
  'yess',
  'yep',
  'yeah',
  'yup',
  'sure',
  'haan',
  'haa',
  'han',
  'ha',
  'haanji',
  'hanji',
  'han ji',
  'haan ji',
  'ji haan',
  'confirm',
  'confirmed',
  'go ahead',
  'do it',
  'theek hai',
  'thik hai',
  'theek h',
  'ok done',
  'okay done',
  'kar do',
  'kardo',
  'हाँ',
  'हां',
  'ठीक है',
  'कर दो',
];

const YES_FOR: Record<ConfirmAction, string[]> = {
  order: [
    ...YES,
    'place it',
    'place order',
    'place the order',
    'order it',
    'book it',
    'order kar do',
  ],
  cancel: [...YES, 'cancel it', 'cancel order', 'cancel the order', 'cancel kar do'],
};

/** May sit beside a yes; none of them is one. */
const FILLER = ['please', 'pls', 'plz', 'ok', 'okay', 'ji', 'sir', 'bhai', 'now', 'thanks'];

export function confirmIntent(message: string, action: ConfirmAction = 'order'): boolean {
  // A question is never an answer, and "ha ha" is laughter.
  if (message.length > 80 || /[?？]|\bha(\s*ha)+\b/i.test(message)) return false;
  const words = message
    .normalize('NFC')
    .toLowerCase()
    .replace(/👍|✅/gu, ' yes ')
    // Letters, their vowel signs and digits stay; the rest separates words.
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  const phrases = YES_FOR[action].map((p) => p.split(' ')).sort((a, b) => b.length - a.length);

  let agreed = false;
  for (let i = 0; i < words.length;) {
    const phrase = phrases.find((p) => p.every((word, j) => words[i + j] === word));
    if (phrase) {
      agreed = true;
      i += phrase.length;
    } else if (FILLER.includes(words[i]!)) {
      i += 1;
    } else {
      return false;
    }
  }
  return agreed;
}
