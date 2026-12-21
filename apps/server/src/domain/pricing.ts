/**
 * Money is whole rupees. Menu prices include tax and delivery is free, so the total is the sum of
 * item prices. The fee and tax fields stay, at zero, so nothing that reads them changes shape.
 * Budgets, "under ₹X" limits and the high-value rule all compare against `total`.
 */
import { HIGH_VALUE_THRESHOLD, type ReconfirmReason } from '@twiggy/shared';

export const DELIVERY_FEE = 0;
export const TAXES = 0;

export interface Price {
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  total: number;
}

export function priceOrder(lines: readonly { qty: number; unitPrice: number }[]): Price {
  const subtotal = lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);
  return {
    subtotal,
    deliveryFee: DELIVERY_FEE,
    taxes: TAXES,
    total: subtotal + DELIVERY_FEE + TAXES,
  };
}

/** A large or over-budget order needs a second yes. */
export function reconfirmReasons(total: number, budget: number): ReconfirmReason[] {
  return [
    ...(total > HIGH_VALUE_THRESHOLD ? (['ABOVE_2000'] as const) : []),
    ...(total > budget ? (['ABOVE_PROFILE_BUDGET'] as const) : []),
  ];
}
