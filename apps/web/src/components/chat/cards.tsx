/** The cards Genie's data parts become. Buttons work only on the newest message. */
import type { GenieData, PreviewView } from '@twiggy/shared';
import { CheckCircle2, Clock, Coffee, ShieldCheck, TriangleAlert, XCircle } from 'lucide-react';
import { clock, rupees } from '../../lib/format';
import { useNow } from '../../lib/hooks';
import { Button, Card } from '../ui';

const CHECKS: Record<PreviewView['safety_receipt'][number]['check'], string> = {
  diet: 'Diet',
  allergens: 'Allergens',
  budget: 'Budget',
  eta: 'Delivery time',
  open: 'Restaurant open',
  constraints: 'Your limits',
};

export function PreviewCard({
  preview,
  live,
  busy,
  onYes,
  onEdit,
}: {
  preview: PreviewView;
  /** Nothing has been said since. */
  live: boolean;
  busy: boolean;
  onYes: () => void;
  onEdit: () => void;
}) {
  const now = useNow(live);
  const left = (Date.parse(preview.expires_at) - now) / 1000;
  const open = live && left > 0;
  return (
    <Card className="border-brand-200" data-testid="preview-card">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-bold">{preview.restaurant.name}</h3>
        <span className="flex items-center gap-1 text-sm text-muted">
          <Clock className="size-3.5" aria-hidden /> about {preview.eta_min} min
        </span>
      </div>
      <ul className="mt-2 divide-y divide-line text-sm">
        {preview.items.map((item) => (
          <li key={item.dish_id} className="flex justify-between gap-3 py-1.5">
            <span>
              {item.name} <span className="text-muted">×{item.qty}</span>
            </span>
            <span>{rupees(item.line_total)}</span>
          </li>
        ))}
      </ul>
      <div className="flex justify-between border-t border-line pt-2 font-bold">
        <span>Total</span>
        <span data-testid="preview-total">{rupees(preview.total)}</span>
      </div>

      <div className="mt-3 rounded-xl bg-green-50 p-3">
        <p className="flex items-center gap-1.5 text-xs font-bold text-green-900">
          <ShieldCheck className="size-4" aria-hidden /> Safety receipt
        </p>
        <ul className="mt-1 space-y-0.5 text-xs text-green-900">
          {preview.safety_receipt.map((check, i) => (
            <li key={i} className="flex gap-1.5">
              <span aria-label={check.pass ? 'passed' : 'needs a second yes'}>
                {check.pass ? '✓' : '!'}
              </span>
              <span>
                <span className="font-semibold">{CHECKS[check.check]}:</span> {check.detail}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {preview.requires_reconfirm && (
        <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-amber-800">
          <TriangleAlert className="size-4" aria-hidden />
          This is a large order: you will be asked to confirm twice.
        </p>
      )}

      {open ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button onClick={onYes} busy={busy} data-testid="yes-button">
            Yes, place order
          </Button>
          <Button variant="outline" onClick={onEdit} disabled={busy}>
            Edit
          </Button>
          <span className="text-xs text-muted">Valid for {clock(left)}</span>
        </div>
      ) : (
        <p className="mt-3 text-xs text-muted">
          {live ? 'This preview has expired. Ask Genie to show it again.' : 'An earlier preview.'}
        </p>
      )}
    </Card>
  );
}

export function ReconfirmCard({
  data,
  live,
  busy,
  onYes,
  onEdit,
}: {
  data: GenieData['reconfirm'];
  live: boolean;
  busy: boolean;
  onYes: () => void;
  onEdit: () => void;
}) {
  return (
    <Card className="border-amber-300 bg-amber-50" data-testid="reconfirm-card">
      <h3 className="flex items-center gap-2 font-bold text-amber-900">
        <TriangleAlert className="size-5" aria-hidden /> Confirm once more: {rupees(data.total)}
      </h3>
      <p className="mt-1 text-sm text-amber-900">
        Nothing is ordered yet. This order is{' '}
        {data.reasons
          .map((reason) => (reason === 'ABOVE_2000' ? 'above ₹2,000' : 'above your budget'))
          .join(' and ')}
        .
      </p>
      {live && (
        <div className="mt-3 flex gap-2">
          <Button onClick={onYes} busy={busy} data-testid="reconfirm-button">
            Yes, I am sure
          </Button>
          <Button variant="outline" onClick={onEdit} disabled={busy}>
            Edit
          </Button>
        </div>
      )}
    </Card>
  );
}

export function CancelCard({
  data,
  live,
  busy,
  onYes,
}: {
  data: GenieData['cancel'];
  live: boolean;
  busy: boolean;
  onYes: () => void;
}) {
  const now = useNow(live);
  const left = (Date.parse(data.cancellable_until) - now) / 1000;
  return (
    <Card>
      <p className="text-sm font-semibold">
        Cancel order {data.order_id} ({rupees(data.total)})?
      </p>
      {live && left > 0 ? (
        <Button className="mt-2" variant="danger" onClick={onYes} busy={busy}>
          Yes, cancel it ({clock(left)})
        </Button>
      ) : (
        <p className="mt-1 text-xs text-muted">This button is no longer active.</p>
      )}
    </Card>
  );
}

export function CancelledCard({ orderId }: { orderId: string }) {
  return (
    <p className="flex items-center gap-2 text-sm font-semibold text-red-700">
      <XCircle className="size-4" aria-hidden /> Order {orderId} cancelled
    </p>
  );
}

export function BusyCard({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Card className="border-brand-200 bg-brand-50" data-testid="busy-card">
      <p className="flex items-center gap-2 font-bold">
        <Coffee className="size-5 text-brand-600" aria-hidden /> Genie is busy
      </p>
      <p className="mt-1 text-sm">{message}</p>
      <p className="mt-1 text-xs text-muted">Your cart is safe, and you can still edit it.</p>
      {onRetry && (
        <Button size="sm" className="mt-3" onClick={onRetry}>
          Try again
        </Button>
      )}
    </Card>
  );
}

export function PlacedNote() {
  return (
    <p className="flex items-center gap-2 text-sm font-semibold text-green-800">
      <CheckCircle2 className="size-4" aria-hidden /> Order placed
    </p>
  );
}
