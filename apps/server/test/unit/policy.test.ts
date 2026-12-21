import { describe, expect, it } from 'vitest';
import { nextOpening, openAlternatives } from '../../src/domain/closed.js';
import { DomainError } from '../../src/domain/errors.js';
import { changeCart, evaluateCart } from '../../src/domain/policy/index.js';
import type { CartLine, CatalogEntry } from '../../src/domain/types.js';
import { at, dish, profile, restaurant } from './fixtures.js';

const now = at('16:00');
const context = { profile: profile(), restaurant: restaurant(), now };

function refusal(run: () => unknown): DomainError {
  try {
    run();
  } catch (error) {
    if (error instanceof DomainError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
}

const add = (cart: CartLine[], over = {}, qty = 1, ctx = context) =>
  changeCart(ctx, cart, { dish: dish(over), qty, mode: 'add' });

describe('adding to the cart', () => {
  it('adds a dish and then more of it', () => {
    expect(add(add([], {}, 2), {}, 3)).toMatchObject([{ qty: 5 }]);
  });

  it.each([
    ['DIET_CONFLICT', profile({ diet: 'veg' }), { dietClass: 'nonveg' as const }],
    ['ALLERGEN_CONFLICT', profile({ allergens: ['peanut'] }), { allergens: ['peanut' as const] }],
    ['ALLERGEN_INFO_MISSING', profile({ allergens: ['soy'] }), { allergensUnknown: true }],
    ['DISH_UNAVAILABLE', profile(), { isAvailable: false }],
  ])('refuses with %s', (code, who, over) => {
    expect(refusal(() => add([], over, 1, { ...context, profile: who })).code).toBe(code);
  });

  it('refuses a restaurant in another city, and says what to do', () => {
    const ctx = { ...context, restaurant: restaurant({ city: 'Mumbai' }) };
    const error = refusal(() => add([], {}, 1, ctx));
    expect(error.code).toBe('RESTAURANT_NOT_IN_YOUR_CITY');
    expect(error.message).toContain('Mumbai');
    expect(error.hint).toContain('Pune');
  });

  it('refuses when closed, by the clock or by the flag', () => {
    for (const ctx of [
      { ...context, now: at('23:30') },
      { ...context, restaurant: restaurant({ isActive: false }) },
    ]) {
      expect(refusal(() => add([], {}, 1, ctx)).code).toBe('RESTAURANT_CLOSED');
    }
  });

  it('keeps one restaurant per cart unless told to replace it', () => {
    const other = dish({ id: 'D1', restaurantId: 'R901' });
    const cart = [{ dish: other, qty: 1 }];
    expect(refusal(() => add(cart)).code).toBe('DIFFERENT_RESTAURANT');
    const replaced = changeCart(context, cart, {
      dish: dish(),
      qty: 1,
      mode: 'add',
      replaceCart: true,
    });
    expect(replaced.map((l) => l.dish.id)).toEqual(['D9000']);
  });

  it('caps one dish at 20 and the cart at 50', () => {
    expect(add([], {}, 20)).toHaveLength(1);
    expect(refusal(() => add(add([], {}, 20), {}, 1)).code).toBe('QUANTITY_LIMIT');
    const forty = add(add([], { id: 'A' }, 20), { id: 'B' }, 20);
    expect(add(forty, { id: 'C' }, 10)).toHaveLength(3);
    expect(refusal(() => add(forty, { id: 'C' }, 11)).code).toBe('QUANTITY_LIMIT');
  });

  it('refuses quantities that are not whole and positive', () => {
    for (const qty of [0, -1, 1.5, Number.NaN]) {
      expect(refusal(() => add(add([], {}, 5), {}, qty)).code, String(qty)).toBe('QUANTITY_LIMIT');
    }
  });

  it('lets a cart shrink even after closing time', () => {
    const cart = add([], {}, 3);
    const late = { ...context, now: at('23:30') };
    const set = (qty: number) => changeCart(late, cart, { dish: dish(), qty, mode: 'set' });
    expect(set(1)).toMatchObject([{ qty: 1 }]);
    expect(set(0)).toEqual([]);
    expect(refusal(() => set(4)).code).toBe('RESTAURANT_CLOSED');
  });
});

describe('closed restaurants', () => {
  const entry = (id: string, over = {}, dishes = {}): CatalogEntry => ({
    restaurant: restaurant({ id, name: `Place ${id}`, ...over }),
    dishes: [dish({ id: `D-${id}`, restaurantId: id, ...dishes })],
  });
  const lateNight = { opensMin: 1080, closesMin: 120 };
  const catalog = [
    entry('R901', { ...lateNight, cuisines: ['Chinese'] }),
    entry('R902', { ...lateNight, lat: 18.56 }),
    entry('R903', {}),
    entry('R904', { ...lateNight, city: 'Mumbai' }),
    entry('R905', lateNight, { allergens: ['dairy'] }),
    entry('R906', { ...lateNight, isActive: false }),
  ];
  const who = profile({ allergens: ['dairy'] });

  it('suggests open, safe places in the city, same cuisine first', () => {
    const found = openAlternatives({
      target: restaurant(),
      profile: who,
      catalog,
      now: at('23:30'),
    });
    expect(found.map((a) => [a.id, a.same_cuisine])).toEqual([
      ['R902', true],
      ['R901', false],
    ]);
  });

  it('says when it opens and what is open instead', () => {
    const ctx = { profile: who, restaurant: restaurant(), now: at('23:30'), catalog };
    const error = refusal(() => evaluateCart(ctx, [{ dish: dish(), qty: 1 }]));
    expect(error.code).toBe('RESTAURANT_CLOSED');
    expect(error.message).toBe('Test Kitchen is closed right now. It opens at 10:00 IST tomorrow.');
    expect(error.hint).toContain('Place R902 (R902)');
    expect(error.details).toMatchObject({ opens_at: '10:00', opens_day: 'tomorrow' });
  });

  it('gives no opening time for a temporary closure', () => {
    const ctx = { profile: who, restaurant: restaurant({ isActive: false }), now };
    const error = refusal(() => evaluateCart(ctx, [{ dish: dish(), qty: 1 }]));
    expect(error.message).toContain('temporarily closed');
    expect(error.details).toMatchObject({ opens_at: null, opens_day: null });
  });

  it('says when the first place opens if nothing is open', () => {
    const shut = [entry('R903', {}), entry('R901', lateNight)];
    const ctx = { profile: who, restaurant: restaurant(), now: at('04:00'), catalog: shut };
    const error = refusal(() => add([], {}, 1, ctx));
    expect(error.hint).toBe(
      'Nothing in Pune is open right now. The first opens at 10:00 IST today.',
    );
    expect(
      nextOpening(
        shut.map((e) => e.restaurant),
        at('16:00'),
      ),
    ).toBeNull();
  });
});

describe('checking the whole cart', () => {
  const cart = [{ dish: dish({ price: 300, spiceLevel: 3 }), qty: 1 }];

  it('prices it, times it and writes a receipt', () => {
    const quote = evaluateCart(context, cart);
    expect(quote.price).toEqual({ subtotal: 300, deliveryFee: 0, taxes: 0, total: 300 });
    expect(quote.etaMin).toBe(25);
    expect(quote.safetyReceipt.map((c) => [c.check, c.pass])).toEqual([
      ['diet', true],
      ['allergens', true],
      ['budget', true],
      ['eta', true],
      ['open', true],
      ['constraints', true],
    ]);
    expect(quote.reconfirmReasons).toEqual([]);
  });

  it('uses the slowest dish for the ETA', () => {
    const two = [...cart, { dish: dish({ id: 'D2', prepTimeMin: 30 }), qty: 1 }];
    expect(evaluateCart(context, two).etaBreakdown.prep_min).toBe(30);
  });

  it('asks twice rather than refusing when over budget', () => {
    const quote = evaluateCart(context, [{ dish: dish({ price: 500 }), qty: 5 }]);
    expect(quote.reconfirmReasons).toEqual(['ABOVE_2000', 'ABOVE_PROFILE_BUDGET']);
    expect(quote.safetyReceipt.find((c) => c.check === 'budget')?.pass).toBe(false);
  });

  it('counts a dish listed twice as one quantity', () => {
    const twice = [
      { dish: dish(), qty: 15 },
      { dish: dish(), qty: 15 },
    ];
    expect(refusal(() => evaluateCart(context, twice)).code).toBe('QUANTITY_LIMIT');
  });

  it('refuses an empty cart', () => {
    expect(refusal(() => evaluateCart(context, [])).code).toBe('CART_EMPTY');
  });

  it('checks again, because the profile may have changed since adding', () => {
    const ctx = { ...context, profile: profile({ allergens: ['gluten'] }) };
    const wheat = [{ dish: dish({ allergens: ['gluten'] }), qty: 1 }];
    expect(refusal(() => evaluateCart(ctx, wheat)).code).toBe('ALLERGEN_CONFLICT');
  });

  it.each([
    ['max_total', { max_total: 299 }],
    ['max_eta_min', { max_eta_min: 24 }],
    ['exclude_allergens', { exclude_allergens: ['groundnut'] }],
    ['min_spice', { min_spice: 4 }],
    ['max_spice', { max_spice: 2 }],
  ])('refuses a cart that breaks %s', (name, constraints) => {
    const nutty = [{ dish: { ...cart[0]!.dish, allergens: ['peanut' as const] }, qty: 1 }];
    const error = refusal(() => evaluateCart(context, nutty, constraints));
    expect(error.code).toBe('CONSTRAINT_VIOLATION');
    expect(error.details.violations).toMatchObject([{ constraint: name }]);
  });

  it('accepts a cart exactly on its limits', () => {
    const limits = { max_total: 300, max_eta_min: 25, min_spice: 3, max_spice: 3 };
    expect(evaluateCart(context, cart, limits).price.total).toBe(300);
  });

  it('enforces veg_only even for someone who eats meat', () => {
    const meat = [{ dish: dish({ dietClass: 'nonveg' }), qty: 1 }];
    expect(refusal(() => evaluateCart(context, meat, { veg_only: true })).code).toBe(
      'CONSTRAINT_VIOLATION',
    );
  });

  it('does not pretend to check an allergen or a limit it cannot read', () => {
    const lupin = { exclude_allergens: ['lupin'] };
    expect(refusal(() => evaluateCart(context, cart, lupin)).code).toBe('CONSTRAINT_VIOLATION');
    expect(() => evaluateCart(context, cart, { maxTotal: 1 } as never)).toThrow(/maxTotal/);
  });
});
