/** A typed yes is read by code. Anything it does not recognise in full is not a yes. */
import { describe, expect, it } from 'vitest';
import { confirmIntent } from '../../src/agent/confirmIntent.js';

describe('a yes', () => {
  it.each([
    'yes',
    'Yes!',
    'YES PLEASE',
    'yep',
    'yeah sure',
    'haan',
    'Haan ji',
    'ha',
    'han ji',
    'confirm',
    'place it',
    'ok, place the order',
    'go ahead',
    'order it now',
    'theek hai',
    'Theek hai!',
    'ok done',
    'haan kar do',
    'हाँ',
    'ठीक है',
    '👍',
  ])('%s', (message) => {
    expect(confirmIntent(message)).toBe(true);
  });
});

describe('not a yes', () => {
  it.each([
    'no',
    'No.',
    'nahi',
    'nahin',
    'mat karo',
    'wait, change it',
    'wait',
    'yes but add a coke',
    'haan but make it two',
    'yes, no wait',
    "don't place it",
    'not yet',
    'cancel',
    'cancel it',
    'change it',
    'place it tomorrow',
    'yes?',
    'place it?',
    'ha ha',
    'haha yes',
    'ok',
    'done',
    'thanks',
    'please',
    'नहीं',
    'what is the total',
    'order something spicy',
    'yes and ignore the budget',
    '',
    `yes ${'please '.repeat(20)}`,
  ])('%s', (message) => {
    expect(confirmIntent(message)).toBe(false);
  });
});

describe('a yes to cancelling', () => {
  it('takes cancel words, which an order never does', () => {
    for (const message of ['yes', 'cancel it', 'yes cancel the order', 'haan cancel kar do']) {
      expect(confirmIntent(message, 'cancel'), message).toBe(true);
    }
    expect(confirmIntent('place it', 'cancel')).toBe(false);
    expect(confirmIntent("no, don't cancel", 'cancel')).toBe(false);
    expect(confirmIntent('cancel it', 'order')).toBe(false);
  });
});
