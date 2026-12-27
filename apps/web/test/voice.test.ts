import { describe, expect, it } from 'vitest';
import { spoken } from '../src/lib/voice.js';

describe('a reply read aloud', () => {
  it('drops markdown, says rupees, and gives the total of a waiting order', () => {
    expect(
      spoken([
        { type: 'text', text: '**Here** is your order, ₹1,234.' },
        {
          type: 'preview',
          data: { total: 1234, restaurant: { id: 'r', name: 'Desi Darbar' } } as never,
        },
      ]),
    ).toBe('Here is your order, 1,234 rupees. The total is 1234 rupees, from Desi Darbar.');
  });
});
