/** One order, live: its five steps, the time left, and cancelling while that is still allowed. */
import type { OrderStatus, TrackView } from '@twiggy/shared';
import { Bike, Check, ChefHat, ClipboardCheck, PackageCheck, ReceiptText } from 'lucide-react';
import { useState } from 'react';
import { api, messageOf } from '../lib/api';
import { useLiveEvents } from '../lib/events';
import { clock, rupees } from '../lib/format';
import { useLoad, useNow } from '../lib/hooks';
import { Button, Card, cn, ErrorNote, Loading } from './ui';

const STEPS: [OrderStatus, string, typeof Bike][] = [
  ['PLACED', 'Placed', ReceiptText],
  ['ACCEPTED', 'Accepted', ClipboardCheck],
  ['PREPARING', 'Cooking', ChefHat],
  ['OUT_FOR_DELIVERY', 'On the way', Bike],
  ['DELIVERED', 'Delivered', PackageCheck],
];

export function OrderTracker({ orderId }: { orderId: string }) {
  const { data: order, error, reload } = useLoad<TrackView>(`/orders/${orderId}`);
  const [cancelling, setCancelling] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const now = useNow(order?.can_cancel === true);

  useLiveEvents((event) => {
    if (event.type === 'open' || (event.type === 'order_status' && event.order_id === orderId)) {
      reload();
    }
  });

  if (!order) {
    return <Card>{error ? <ErrorNote onRetry={reload}>{error}</ErrorNote> : <Loading />}</Card>;
  }

  const cancelled = order.status === 'CANCELLED';
  const at = STEPS.findIndex(([status]) => status === order.status);
  const left = (Date.parse(order.cancellable_until) - now) / 1000;

  async function cancel() {
    setCancelling(true);
    setRefused(null);
    try {
      await api(`/orders/${orderId}/cancel`, { method: 'POST', body: {} });
    } catch (caught) {
      setRefused(messageOf(caught));
    }
    reload();
    setCancelling(false);
  }

  return (
    <Card data-testid="order-tracker" data-status={order.status}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-bold">{order.restaurant.name}</h3>
        <span className="font-semibold">{rupees(order.total)}</span>
      </div>
      <p className="text-sm text-muted">
        {order.items.map((item) => `${item.name} ×${item.qty}`).join(', ')}
      </p>

      {cancelled ? (
        <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-800">
          Cancelled
        </p>
      ) : (
        <ol className="mt-4 flex" aria-label="Order progress">
          {STEPS.map(([status, label, Icon], i) => (
            <li
              key={status}
              className="relative flex flex-1 flex-col items-center gap-1 text-center"
              aria-current={i === at ? 'step' : undefined}
            >
              {i > 0 && (
                <span
                  className={cn(
                    'absolute top-4 right-1/2 h-0.5 w-full -translate-y-1/2',
                    i <= at ? 'bg-brand-500' : 'bg-line',
                  )}
                />
              )}
              <span
                className={cn(
                  'relative z-10 grid size-8 place-items-center rounded-full',
                  i <= at ? 'bg-brand-600 text-white' : 'bg-line text-muted',
                  i === at && order.status !== 'DELIVERED' && 'ring-4 ring-brand-100',
                )}
              >
                {i < at || order.status === 'DELIVERED' ? (
                  <Check className="size-4" aria-hidden />
                ) : (
                  <Icon className="size-4" aria-hidden />
                )}
              </span>
              <span className={cn('text-[11px] leading-tight', i === at && 'font-bold')}>
                {label}
              </span>
            </li>
          ))}
        </ol>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-muted">
          {order.status === 'DELIVERED'
            ? 'Enjoy your meal!'
            : order.eta_remaining_min !== null && `About ${order.eta_remaining_min} min to go`}
        </span>
        {order.can_cancel && left > 0 && (
          <Button variant="danger" size="sm" onClick={() => void cancel()} busy={cancelling}>
            Cancel order ({clock(left)})
          </Button>
        )}
      </div>
      <p className="mt-1 text-xs text-muted">Order {order.order_id}</p>
      {refused && (
        <div className="mt-2">
          <ErrorNote>{refused}</ErrorNote>
        </div>
      )}
    </Card>
  );
}
