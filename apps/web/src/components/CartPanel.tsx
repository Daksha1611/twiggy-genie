/**
 * The cart, as the server has it. It is read again whenever it changes anywhere: here, by Genie,
 * or by an outside agent on /mcp.
 */
import type { CartView } from '@twiggy/shared';
import { Clock, Minus, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api, messageOf } from '../lib/api';
import { useLiveEvents } from '../lib/events';
import { rupees } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { Badge, Button, cn, Empty, ErrorNote, Loading } from './ui';

export function useCart() {
  const { data: cart, error, reload } = useLoad<CartView>('/cart');
  const [failed, setFailed] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useLiveEvents((event) => {
    if (event.type === 'cart_updated' || event.type === 'open') reload();
  });

  async function change(method: 'PATCH' | 'DELETE', path: string, body?: unknown) {
    setSaving(true);
    setFailed(null);
    try {
      await api(path, { method, body });
    } catch (caught) {
      setFailed(messageOf(caught));
    }
    reload();
    setSaving(false);
  }

  return {
    cart,
    error: failed ?? error,
    saving,
    reload,
    count: cart?.items.reduce((sum, item) => sum + item.qty, 0) ?? 0,
    setQty: (dishId: string, quantity: number) =>
      change('PATCH', `/cart/items/${encodeURIComponent(dishId)}`, { quantity }),
    remove: (dishId: string) => change('DELETE', `/cart/items/${encodeURIComponent(dishId)}`),
    clear: () => change('DELETE', '/cart'),
  };
}

export function CartPanel({
  state,
  budget,
}: {
  state: ReturnType<typeof useCart>;
  budget: number;
}) {
  const { cart, error, saving, reload, setQty, remove, clear } = state;

  return (
    <section aria-label="Your cart" data-testid="cart-panel" className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 font-bold">
          <ShoppingBag className="size-4 text-brand-600" aria-hidden /> Your cart
        </h2>
        {!!cart?.items.length && (
          <Button variant="ghost" size="sm" onClick={() => void clear()} disabled={saving}>
            Clear
          </Button>
        )}
      </div>
      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!cart ? (
        !error && <Loading label="Loading cart" />
      ) : cart.restaurant === null ? (
        <Empty icon={<ShoppingBag className="size-5" />} title="Your cart is empty">
          Tell Genie what you feel like eating.
        </Empty>
      ) : (
        <>
          <div>
            <p className="font-semibold">{cart.restaurant.name}</p>
            <p className="mt-0.5 flex items-center gap-2 text-xs text-muted">
              <Badge className={cn(!cart.is_open && 'bg-red-50 text-red-700')}>
                {cart.is_open ? 'Open' : 'Closed'}
              </Badge>
              {cart.eta_min !== null && (
                <span className="flex items-center gap-1">
                  <Clock className="size-3" aria-hidden /> about {cart.eta_min} min
                </span>
              )}
            </p>
          </div>
          <ul className="divide-y divide-line">
            {cart.items.map((item) => (
              <li key={item.dish_id} className="py-2" data-testid="cart-item">
                <div className="flex justify-between gap-2 text-sm">
                  <span className="font-medium">{item.name}</span>
                  <span className="font-semibold">{rupees(item.line_total)}</span>
                </div>
                <div className="mt-1 flex items-center justify-between">
                  <span className="text-xs text-muted">
                    {rupees(item.unit_price)} each · spice {item.spice_level}/5
                  </span>
                  <span className="flex items-center gap-1">
                    <Button
                      variant="outline"
                      size="icon"
                      className="size-7"
                      aria-label={`One less ${item.name}`}
                      onClick={() => void setQty(item.dish_id, item.qty - 1)}
                      disabled={saving}
                    >
                      {item.qty === 1 ? (
                        <Trash2 className="size-3" />
                      ) : (
                        <Minus className="size-3" />
                      )}
                    </Button>
                    <span className="w-6 text-center text-sm font-semibold">{item.qty}</span>
                    <Button
                      variant="outline"
                      size="icon"
                      className="size-7"
                      aria-label={`One more ${item.name}`}
                      onClick={() => void setQty(item.dish_id, item.qty + 1)}
                      disabled={saving}
                    >
                      <Plus className="size-3" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      aria-label={`Remove ${item.name}`}
                      onClick={() => void remove(item.dish_id)}
                      disabled={saving}
                    >
                      <Trash2 className="size-3" />
                    </Button>
                  </span>
                </div>
              </li>
            ))}
          </ul>
          <dl className="space-y-1 border-t border-line pt-2 text-sm">
            {(
              [
                ['Subtotal', cart.subtotal],
                ['Delivery fee', cart.delivery_fee],
                ['Taxes', cart.taxes],
              ] as const
            ).map(([label, amount]) => (
              <div key={label} className="flex justify-between text-muted">
                <dt>{label}</dt>
                <dd>{rupees(amount)}</dd>
              </div>
            ))}
            <div className="flex justify-between text-base font-bold">
              <dt>Total</dt>
              <dd data-testid="cart-total">{rupees(cart.total)}</dd>
            </div>
          </dl>
          <div>
            <div
              className="h-2 overflow-hidden rounded-full bg-line"
              role="meter"
              aria-label="Total against your budget"
              aria-valuenow={cart.total}
              aria-valuemin={0}
              aria-valuemax={budget}
            >
              <div
                className={cn('h-full', cart.total > budget ? 'bg-red-600' : 'bg-brand-500')}
                style={{ width: `${Math.min(100, (cart.total / budget) * 100)}%` }}
              />
            </div>
            <p className="mt-1 text-xs text-muted">
              {cart.total > budget
                ? `${rupees(cart.total - budget)} over your ${rupees(budget)} budget`
                : `${rupees(budget - cart.total)} left of ${rupees(budget)}`}
            </p>
          </div>
          {cart.warnings.map((warning) => (
            <p key={warning} className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {warning}
            </p>
          ))}
        </>
      )}
    </section>
  );
}
