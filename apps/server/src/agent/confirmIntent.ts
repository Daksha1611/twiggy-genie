/**
 * Whether a typed message is a plain yes. Decided by code, never by a model.
 *
 * It works from a list of what may appear, not of what may not: every word has to belong to a yes
 * or be politeness. So "no", "nahi", "wait, change it", "yes but add a coke" and anything else
 * unforeseen are all "not a yes", and go to the model as an ordinary message.
 *
 * A grunt that could mean yes, such as "ok", "ha" or "hmm", is neither: it places nothing, and
 * Genie asks again in so many words.
 */
export type ConfirmAction = 'order' | 'cancel';
export type Reply = 'yes' | 'unsure' | 'other';

const YES = [
  'yes',
  'yess',
  'yep',
  'yeah',
  'yup',
  'sure',
  'haan',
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

/** On their own these may or may not mean yes, so they are asked about. */
const UNSURE = [
  'ha',
  'haa',
  'han',
  'ok',
  'okay',
  'okk',
  'k',
  'kk',
  'hm',
  'hmm',
  'hmmm',
  'acha',
  'accha',
  'done',
  'fine',
  'हा',
  'अच्छा',
];

export const confirmIntent = (message: string, action: ConfirmAction = 'order'): boolean =>
  readReply(message, action) === 'yes';

export function readReply(message: string, action: ConfirmAction = 'order'): Reply {
  // A question is never an answer, and "ha ha" is laughter.
  if (message.length > 80 || /[?？]|\bha(\s*ha)+\b/i.test(message)) return 'other';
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
    } else if (FILLER.includes(words[i]!) || UNSURE.includes(words[i]!)) {
      i += 1;
    } else {
      return 'other';
    }
  }
  const grunted = words.filter((word) => UNSURE.includes(word));
  // "ok, yes" is a yes; "ha, confirm" too.
  if (agreed) return 'yes';
  return grunted.length > 0 ? 'unsure' : 'other';
}
