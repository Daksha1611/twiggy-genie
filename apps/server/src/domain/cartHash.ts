/** Ties a confirmation to the exact cart, prices, total and address the user was shown. */
import { createHash } from 'node:crypto';

export function cartHash(input: {
  restaurantId: string;
  lines: readonly { dishId: string; qty: number; unitPrice: number }[];
  total: number;
  lat: number;
  lng: number;
  addressLine: string;
}): string {
  const lines = [...input.lines]
    .sort((a, b) => (a.dishId < b.dishId ? -1 : a.dishId > b.dishId ? 1 : 0))
    .map((line) => [line.dishId, line.qty, line.unitPrice]);
  // JSON keeps the fields apart, so no value can be read as part of its neighbour.
  const payload = JSON.stringify([
    input.restaurantId,
    lines,
    input.total,
    input.lat,
    input.lng,
    input.addressLine,
  ]);
  return createHash('sha256').update(payload).digest('hex');
}
