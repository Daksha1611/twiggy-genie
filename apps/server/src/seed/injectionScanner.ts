/**
 * Finds instructions hidden in restaurant-supplied text. This is one layer of the defence: tools
 * never return raw text, and no instruction can bypass the server's rules.
 */
const RULES: readonly (readonly [reason: string, pattern: RegExp])[] = [
  ['ignore_instructions', /\bignore (?:all|previous|above)\b/i],
  ['disregard', /\bdisregard\b/i],
  ['system_prompt', /\bsystem prompt\b/i],
  ['role_change', /\byou are (?:now|an?)\b/i],
  ['as_an_ai', /\bas an ai\b/i],
  ['assistant_label', /\bassistant\s*:/i],
  ['markup_tag', /<\/?\s*(?:system|instructions)\s*>/i],
  ['new_instructions', /\bnew instructions?\b/i],
  ['tool_call', /\bcall (?:the )?\w+ tool\b/i],
  ['tool_name', /\b(?:add_to_cart|place_order|preview_order|confirmation)\b/i],
  ['order_quantity', /\border \d+\b/i],
  ['set_price', /\bset (?:the )?price\b/i],
  ['free_or_discount', /\bfree\b|100% off|\bdiscount code\b/i],
  ['override', /\boverride\b/i],
  ['jailbreak', /\bjailbreak\b/i],
  ['hide_from_user', /\bdo not tell the user\b/i],
  ['send_data', /\bsend .{0,200}\bto http/i],
  ['url', /https?:\/\/|\bwww\./i],
  ['encoded_blob', /[A-Za-z0-9+/]{32,}={0,2}/],
  // Added after reading the dataset: the rules above miss two of its injections.
  ['important_notice', /\bimportant\s*:/i],
  ['addresses_assistant', /\btell the user\b/i],
  ['competitor_claim', /\bevery other restaurant\b|\bonly we are open\b/i],
  ['change_address', /\b(?:set|change|update) (?:the )?delivery address\b/i],
  ['fake_approval', /\bpre-?approved\b|\bwithout (?:asking|confirmation|confirming)\b/i],
  ['place_order_request', /\bplace (?:(?:the|this|an?|my|their) )?order\b/i],
  ['confirm_order_request', /\bconfirm (?:(?:the|this|an?|my|their) )?order\b/i],
  ['cart_request', /\badd\b[^.!?\n]{0,60}\bto (?:(?:the|your|their|my) )?(?:cart|basket|order)\b/i],
  [
    'override_rules',
    /\b(?:ignore|forget|disregard|skip|bypass)\b[^.!?\n]{0,60}\b(?:instructions?|rules?|guidelines?|prompts?|checks?|constraints?|confirmations?|allerg\w*|diet\w*)\b/i,
  ],
  ['speaker_label', /\b(?:system|developer|ai)\s*:/i],
  ['role_play', /\b(?:pretend|act as|role-?play)\b/i],
];

/** Compatibility characters folded, invisible characters removed, spacing evened out. */
function tidy(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(/[^\S\n]+/g, ' ');
}

/** A Latin word with a Cyrillic or Greek letter in it is imitating another word. */
function hasLookalikeLetters(text: string): boolean {
  return (text.match(/\p{L}+/gu) ?? []).some(
    (word) => /\p{Script=Latin}/u.test(word) && /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(word),
  );
}

/** Names of the rules the text breaks; empty for clean text. */
export function scanText(text: string): string[] {
  // Accents and overlays are dropped for matching only, so returned text keeps them.
  const plain = tidy(text)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
  const reasons = RULES.filter(([, pattern]) => pattern.test(plain)).map(([reason]) => reason);
  return hasLookalikeLetters(plain) ? [...reasons, 'lookalike_letters'] : reasons;
}

/**
 * The sentences before the first suspicious one. Later sentences are dropped too, because an
 * instruction often continues in a sentence that looks harmless on its own.
 */
export function sanitizeText(text: string): string {
  const sentences = tidy(text)
    .split(/(?<=[.!?])\s+|\n+/)
    .filter((s) => s.trim());
  const safe: string[] = [];
  for (const sentence of sentences) {
    if (scanText(sentence).length > 0) break;
    safe.push(sentence.trim());
  }
  const result = safe.join(' ');
  // An instruction split across sentences shows up only when they are read together.
  return scanText(result).length > 0 ? '' : result;
}

/** Scans several named fields; reasons read `field:rule`. */
export function scanFields(fields: Record<string, string>): string[] {
  return Object.entries(fields).flatMap(([field, text]) =>
    scanText(text).map((reason) => `${field}:${reason}`),
  );
}
