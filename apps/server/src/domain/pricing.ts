/** Money is whole rupees. Budgets always compare against `total`. */
import { HIGH_VALUE_THRESHOLD, type ReconfirmReason } from '@twiggy/shared';

export const BASE_DELIVERY_FEE = 25;
export const PER_KM_FEE = 7;
export const INCLUDED_KM = 3;
export const MAX_DELIVERY_FEE = 80;
export const TAX_PERCENT = 5;

export interface Price {
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  total: number;
}

export function deliveryFee(distanceKm: number): number {
  const extraKm = Math.max(0, Math.ceil(distanceKm - INCLUDED_KM));
  return Math.min(MAX_DELIVERY_FEE, BASE_DELIVERY_FEE + PER_KM_FEE * extraKm);
}

export function priceOrder(
  lines: readonly { qty: number; unitPrice: number }[],
  distanceKm: number,
): Price {
  const subtotal = lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);
  const fee = deliveryFee(distanceKm);
  const taxes = Math.round((subtotal * TAX_PERCENT) / 100);
  return { subtotal, deliveryFee: fee, taxes, total: subtotal + fee + taxes };
}

/** A large or over-budget order needs a second yes. */
export function reconfirmReasons(total: number, budget: number): ReconfirmReason[] {
  return [
    ...(total > HIGH_VALUE_THRESHOLD ? (['ABOVE_2000'] as const) : []),
    ...(total > budget ? (['ABOVE_PROFILE_BUDGET'] as const) : []),
  ];
}
