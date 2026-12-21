import { HIGH_VALUE_THRESHOLD } from '@twiggy/shared';
import { describe, expect, it } from 'vitest';
import { cartHash } from '../../src/domain/cartHash.js';
import { deliveryFee, priceOrder, reconfirmReasons } from '../../src/domain/pricing.js';

describe('delivery fee', () => {
  it.each([
    [0, 25],
    [3, 25],
    [3.01, 32],
    [4, 32],
    [4.2, 39],
    [10, 74],
    [10.1, 80],
    [50, 80],
  ])('%s km costs ₹%s', (km, fee) => {
    expect(deliveryFee(km)).toBe(fee);
  });
});

describe('totals', () => {
  it('adds fee and 5% tax to the subtotal', () => {
    expect(priceOrder([{ qty: 2, unitPrice: 150 }], 1)).toEqual({
      subtotal: 300,
      deliveryFee: 25,
      taxes: 15,
      total: 340,
    });
  });

  it('rounds half a rupee of tax up', () => {
    expect(priceOrder([{ qty: 1, unitPrice: 1010 }], 0).taxes).toBe(51);
  });
});

describe('high-value rule', () => {
  it('uses ₹2,000', () => {
    expect(HIGH_VALUE_THRESHOLD).toBe(2000);
  });

  it.each([
    [500, 500, []],
    [501, 500, ['ABOVE_PROFILE_BUDGET']],
    [2000, 5000, []],
    [2001, 5000, ['ABOVE_2000']],
    [2001, 400, ['ABOVE_2000', 'ABOVE_PROFILE_BUDGET']],
  ])('₹%s against a budget of ₹%s', (total, budget, reasons) => {
    expect(reconfirmReasons(total, budget)).toEqual(reasons);
  });
});

describe('cart hash', () => {
  const cart = {
    restaurantId: 'R001',
    lines: [
      { dishId: 'D0001', qty: 1, unitPrice: 100 },
      { dishId: 'D0002', qty: 2, unitPrice: 200 },
    ],
    total: 550,
    lat: 18.5,
    lng: 73.8,
  };

  it('does not depend on the order of the lines', () => {
    expect(cartHash({ ...cart, lines: [...cart.lines].reverse() })).toBe(cartHash(cart));
    expect(cartHash(cart)).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([
    ['restaurant', { restaurantId: 'R002' }],
    ['quantity', { lines: [{ dishId: 'D0001', qty: 2, unitPrice: 100 }, cart.lines[1]!] }],
    ['price', { lines: [{ dishId: 'D0001', qty: 1, unitPrice: 99 }, cart.lines[1]!] }],
    ['dish', { lines: [{ dishId: 'D0003', qty: 1, unitPrice: 100 }, cart.lines[1]!] }],
    ['total', { total: 551 }],
    ['address', { lat: 18.5001 }],
  ])('changes with the %s', (_, change) => {
    expect(cartHash({ ...cart, ...change })).not.toBe(cartHash(cart));
  });
});
