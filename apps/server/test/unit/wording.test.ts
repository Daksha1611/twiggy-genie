/** How names are spelt in Genie's words, and what it says beside a preview card. */
import type { PreviewView } from '@twiggy/shared';
import { describe, expect, it } from 'vitest';
import { systemPrompt, writesHinglish } from '../../src/agent/prompt.js';
import {
  asksWhichDish,
  cardLine,
  exactNames,
  inventedPrice,
  namesIn,
  pricesIn,
} from '../../src/agent/wording.js';

describe('names', () => {
  const names = ['Dosa Junction 7', 'Dosa Junction 17', 'Paneer Tikka', 'Meghana Biryani House'];

  it.each([
    ['From Dosa Juncton 7, ₹200.', 'From Dosa Junction 7, ₹200.'],
    ['Try the panner tikka.', 'Try the Paneer Tikka.'],
    ['Megana Biryani House is open', 'Meghana Biryani House is open'],
    ['meghana biryani house', 'Meghana Biryani House'],
  ])('puts "%s" right', (said, meant) => {
    expect(exactNames(said, names)).toBe(meant);
  });

  it.each([
    'From Dosa Junction 8, ₹200.',
    'Dosa Junction 17 or Dosa Junction 7?',
    'Two Paneer Tikkas please',
    'A biryani house nearby',
    'Nothing here is a name.',
    'Meghana Biryani House (Large) has it',
  ])('leaves "%s" alone', (said) => {
    expect(exactNames(said, names)).toBe(said);
  });

  it('are read from a tool result, with and without the part in brackets', () => {
    const found = namesIn({
      restaurants: [{ name: 'Urban Darbar 24', matching_dishes: [{ name: 'Veg Pulao (Large)' }] }],
    });
    expect([...found].sort()).toEqual(['Urban Darbar 24', 'Veg Pulao', 'Veg Pulao (Large)']);
  });
});

describe('the line beside a preview card', () => {
  const preview = {
    restaurant: { name: 'Dosa Cafe 8' },
    items: [{ name: 'Bhel Puri (Regular)', qty: 1 }],
    total: 114,
    requires_reconfirm: false,
  } as unknown as PreviewView;
  const ours = "Here's your order. Tap Yes or type yes to place it.";

  it("keeps the model's line when it repeats nothing", () => {
    expect(cardLine('Tap Yes or type yes to place it.', preview)).toBe(
      'Tap Yes or type yes to place it.',
    );
    expect(cardLine('Yeh raha aapka order, yes likhiye.', preview)).toBe(
      'Yeh raha aapka order, yes likhiye.',
    );
  });

  it('keeps what the card does not show and drops what it does', () => {
    const said =
      'Only a milder version of the same dish was available. It is Bhel Puri from Dosa Cafe 8, total ₹114. Shall I confirm it?';
    expect(cardLine(said, preview)).toBe(
      'Only a milder version of the same dish was available. Shall I confirm it?',
    );
  });

  it('drops the sentence with the card in it and keeps the ask', () => {
    expect(cardLine('Bhel Puri ×1 from Dosa Cafe 8: ₹114. Reply yes.', preview)).toBe('Reply yes.');
  });

  it.each(['', '- Bhel Puri\n- Total 114', 'I found a great option for you.'])(
    'is Genie\'s own for "%s"',
    (said) => {
      expect(cardLine(said, preview)).toBe(ours);
    },
  );

  it('says that a large order is confirmed twice', () => {
    expect(cardLine('', { ...preview, requires_reconfirm: true })).toContain('confirm twice');
  });
});

describe('a price in a question', () => {
  const known = pricesIn({ restaurants: [{ matching_dishes: [{ price: 228 }] }], total: 1250 });

  it.each([
    ['Kadai Paneer ₹228', 'Poha'],
    ['Under ₹300', 'Skip'],
    ['The lot, Rs. 1,250', 'No'],
    ['Veg thali', 'Punjabi'],
  ])('may be "%s": a tool gave it, or the user did', (...options) => {
    expect(inventedPrice(options, known, 'something under 300')).toBeUndefined();
  });

  it('may not be one from nowhere', () => {
    expect(inventedPrice(['Dal Tadka (₹120)'], known, 'jain food')).toBe(120);
  });
});

describe('a question that only real dishes answer', () => {
  it.each(['Which dish would you like two of?', 'What would you like two of?'])(
    'is "%s"',
    (question) => expect(asksWhichDish(question)).toBe(true),
  );

  it.each(['Sweet or spicy?', 'What would you like to order?', 'Which city are you in?'])(
    'is not "%s"',
    (question) => expect(asksWhichDish(question)).toBe(false),
  );
});

describe('the language of the reply', () => {
  it.each(['make it two', 'order something spicy under 300', 'do you have dosa?', 'yes'])(
    'is English for "%s"',
    (said) => {
      expect(writesHinglish(said)).toBe(false);
    },
  );

  it.each(['kuch bhi mangwa do', 'do chicken biryani bhej do', 'jain khana chahiye', 'मीठा'])(
    'follows the user for "%s"',
    (said) => {
      expect(writesHinglish(said)).toBe(true);
    },
  );

  it('is told to the model', () => {
    const profile = { diet: 'veg', allergens: [], budget: 500, city: 'Pune' } as const;
    const prompt = (hinglish: boolean) =>
      systemPrompt({ ...profile, allergens: [] }, undefined, hinglish);
    expect(prompt(false)).toContain('reply in English only');
    expect(prompt(true)).toContain('reply the same way');
  });
});
