import type { OrderView } from '@twiggy/shared';
import { ReceiptText } from 'lucide-react';
import { Link } from 'react-router';
import { Page } from '../components/Layout';
import { OrderTracker } from '../components/OrderTracker';
import { Badge, Card, cn, Empty, ErrorNote, Loading } from '../components/ui';
import { useLiveEvents } from '../lib/events';
import { dateTime, rupees } from '../lib/format';
import { useLoad } from '../lib/hooks';

const active = (order: OrderView) => !['DELIVERED', 'CANCELLED'].includes(order.status);

export function Orders() {
  const { data, error, reload } = useLoad<{ orders: OrderView[] }>('/orders');
  // Orders made elsewhere, such as by an agent on /mcp, change the cart as they are placed.
  useLiveEvents((event) => {
    if (event.type !== 'open') reload();
  });

  return (
    <Page title="Orders" intro="Your latest orders. Those on the way update by themselves.">
      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!data ? (
        !error && <Loading label="Loading orders" />
      ) : data.orders.length === 0 ? (
        <Card>
          <Empty icon={<ReceiptText className="size-5" />} title="No orders yet">
            <Link to="/" className="font-semibold text-brand-700">
              Ask Genie for something to eat
            </Link>
          </Empty>
        </Card>
      ) : (
        <>
          {data.orders.filter(active).map((order) => (
            <OrderTracker key={order.order_id} orderId={order.order_id} />
          ))}
          {data.orders
            .filter((order) => !active(order))
            .map((order) => (
              <Card key={order.order_id}>
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="font-bold">{order.restaurant.name}</h2>
                  <span className="font-semibold">{rupees(order.total)}</span>
                </div>
                <p className="text-sm text-muted">
                  {order.items.map((item) => `${item.name} ×${item.qty}`).join(', ')}
                </p>
                <p className="mt-2 flex items-center justify-between text-xs text-muted">
                  <span>{dateTime(order.placed_at)}</span>
                  <Badge
                    className={cn(
                      order.status === 'CANCELLED'
                        ? 'bg-red-50 text-red-700'
                        : 'bg-green-50 text-green-800',
                    )}
                  >
                    {order.status === 'CANCELLED' ? 'Cancelled' : 'Delivered'}
                  </Badge>
                </p>
              </Card>
            ))}
        </>
      )}
    </Page>
  );
}
