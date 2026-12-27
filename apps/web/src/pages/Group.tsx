/**
 * Group orders. `/group` starts one; `/g/:code` is the shared page, where each person adds their
 * own dishes and only the host confirms. The server applies every rule.
 */
import type { GroupView, PlaceResult, PreviewView, SearchResult } from '@twiggy/shared';
import { Minus, Plus, Users } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Button, Card, ErrorNote, Loading } from '../components/ui';
import { api, messageOf } from '../lib/api';
import { allergenLabel, rupees } from '../lib/format';

/** How often others' additions are fetched. */
const REFRESH_MS = 3000;

export function GroupStart() {
  const navigate = useNavigate();
  const [found, setFound] = useState<SearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState('');

  useEffect(() => {
    void api<SearchResult>('/restaurants?sort=rating&limit=12').then(setFound, (caught: unknown) =>
      setError(messageOf(caught)),
    );
  }, []);

  async function start(restaurantId: string) {
    setError(null);
    try {
      const group = await api<GroupView>('/group', {
        method: 'POST',
        body: { restaurant_id: restaurantId },
      });
      void navigate(`/g/${group.code}`);
    } catch (caught) {
      setError(messageOf(caught));
    }
  }

  const places = found ? [...found.restaurants, ...found.alternatives] : [];
  return (
    <div className="mx-auto w-full max-w-2xl space-y-3 overflow-y-auto p-4">
      <h1 className="text-xl font-bold">Order together</h1>
      <p className="text-sm text-muted">
        Pick a restaurant and share the link. Everyone adds their own dishes, each checked against
        their own diet and allergies. You confirm and pay.
      </p>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (code.trim()) void navigate(`/g/${code.trim().toUpperCase()}`);
        }}
      >
        <input
          className="min-w-0 flex-1 rounded-xl border border-line px-3 py-2 text-sm"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Have a code? Enter it"
          aria-label="Group code"
          maxLength={8}
        />
        <Button type="submit" variant="outline">
          Join
        </Button>
      </form>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!found && !error && <Loading label="Finding open restaurants" />}
      {found && places.length === 0 && <p>No restaurant is open for you right now.</p>}
      {places.map((place) => (
        <Card key={place.id} className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate font-semibold">{place.name}</p>
            <p className="text-xs text-muted">
              ★ {place.rating} · about {place.eta_min} min · {place.cuisines.join(', ')}
            </p>
          </div>
          <Button size="sm" onClick={() => void start(place.id)}>
            Start
          </Button>
        </Card>
      ))}
    </div>
  );
}

export function GroupPage() {
  const code = useParams().code!.toUpperCase();
  useEffect(() => sessionStorage.removeItem('twiggy.invite'), []);
  const [group, setGroup] = useState<GroupView | null>(null);
  const [quote, setQuote] = useState<PreviewView | null>(null);
  /** The id a yes would use: the preview's, or the one for a second yes. */
  const [asking, setAsking] = useState<{ id: string; total: number; again: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = useCallback(
    () =>
      api<GroupView>(`/group/${code}`).then(setGroup, (caught: unknown) =>
        setError(messageOf(caught)),
      ),
    [code],
  );
  const open = group?.status === 'OPEN';
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [open, load]);

  /** Runs one request, showing its refusal. */
  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (caught) {
      setError(messageOf(caught));
      setAsking(null);
      setQuote(null);
    } finally {
      setBusy(false);
      void load();
    }
  }

  const setQty = (dishId: string, quantity: number) =>
    act(async () => {
      setAsking(null);
      setQuote(null);
      setGroup(
        await api<GroupView>(`/group/${code}/items/${dishId}`, {
          method: 'PUT',
          body: { quantity },
        }),
      );
    });

  const review = () =>
    act(async () => {
      const preview = await api<PreviewView>(`/group/${code}/preview`, { method: 'POST' });
      setQuote(preview);
      setAsking({ id: preview.confirmation_id, total: preview.total, again: false });
    });

  const confirm = () =>
    act(async () => {
      const result = await api<PlaceResult>(`/group/${code}/place`, {
        method: 'POST',
        body: { confirmation_id: asking!.id },
      });
      if (result.status === 'RECONFIRM_REQUIRED') {
        setAsking({ id: result.confirmation_id, total: result.total, again: true });
      } else {
        setAsking(null);
        setQuote(null);
      }
    });

  if (!group) {
    return (
      <div className="mx-auto w-full max-w-2xl p-4">
        {error ? <ErrorNote>{error}</ErrorNote> : <Loading label="Opening the group" />}
      </div>
    );
  }
  const mine = new Map(
    group.people.find((p) => p.is_you)?.items.map((i) => [i.dish_id, i.qty]) ?? [],
  );
  const link = `${location.origin}/g/${group.code}`;
  const items = group.people.reduce((sum, p) => sum + p.items.length, 0);

  return (
    <div className="mx-auto w-full max-w-2xl space-y-3 overflow-y-auto p-4">
      <h1 className="flex items-center gap-2 text-xl font-bold">
        <Users className="size-5 text-brand-600" aria-hidden /> {group.restaurant.name}
      </h1>
      {group.status === 'PLACED' && (
        <Card data-testid="group-placed">
          <p className="font-semibold">The order is placed.</p>
          {group.is_host && (
            <Link to="/orders" className="text-sm text-brand-700 underline">
              Track it
            </Link>
          )}
        </Card>
      )}
      {group.status === 'EXPIRED' && <ErrorNote>This group order has expired.</ErrorNote>}
      {open && (
        <Card className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm">
            Code <strong data-testid="group-code">{group.code}</strong> · share the link
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void navigator.clipboard?.writeText(link).then(() => setCopied(true));
            }}
          >
            {copied ? 'Copied' : 'Copy link'}
          </Button>
        </Card>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
      {group.avoid.length > 0 && (
        <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="note">
          Someone here avoids {group.avoid.map((a) => allergenLabel(a).toLowerCase()).join(', ')}.
          Check before sharing dishes.
        </p>
      )}

      <Card className="space-y-3">
        {group.people.map((person) => (
          <div key={person.label} data-testid="group-person">
            <p className="flex justify-between font-semibold">
              <span>
                {person.label}
                {person.is_you && ' (you)'}
              </span>
              <span>{rupees(person.share)}</span>
            </p>
            {person.items.length === 0 ? (
              <p className="text-sm text-muted">Nothing yet</p>
            ) : (
              person.items.map((item) => (
                <p key={item.dish_id} className="flex justify-between text-sm text-muted">
                  <span>
                    {item.qty} × {item.name}
                  </span>
                  <span className="flex items-center gap-2">
                    {rupees(item.line_total)}
                    {/* From here too: a dish no longer safe for you has left your menu. */}
                    {person.is_you && open && (
                      <button
                        type="button"
                        className="text-xs text-brand-700 underline"
                        disabled={busy}
                        aria-label={`Remove ${item.name}`}
                        onClick={() => void setQty(item.dish_id, 0)}
                      >
                        Remove
                      </button>
                    )}
                  </span>
                </p>
              ))
            )}
          </div>
        ))}
        <p className="flex justify-between border-t border-line pt-2 font-bold">
          <span>Total with fees and taxes</span>
          <span>{rupees(group.total)}</span>
        </p>
      </Card>

      {open && group.is_host && !asking && (
        <Button className="w-full" busy={busy} disabled={items === 0} onClick={() => void review()}>
          Review order
        </Button>
      )}
      {open && asking && (
        <Card className="space-y-2" data-testid="group-confirm">
          <p className="font-semibold">
            {asking.again
              ? `${rupees(asking.total)} is a large order. Confirm once more.`
              : `Place this order for ${rupees(asking.total)}?`}
          </p>
          {quote && !asking.again && (
            <p className="text-sm text-muted">Arrives in about {quote.eta_min} min.</p>
          )}
          <div className="flex gap-2">
            <Button busy={busy} onClick={() => void confirm()}>
              Yes, place order
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setAsking(null);
                setQuote(null);
              }}
            >
              Not yet
            </Button>
          </div>
        </Card>
      )}

      {open && (
        <Card className="space-y-2">
          <p className="font-semibold">Add your dishes</p>
          <p className="text-xs text-muted">Only what is safe for your profile is listed.</p>
          {group.menu.map((dish) => (
            <div key={dish.dish_id} className="flex items-center justify-between gap-2">
              <span className="min-w-0 text-sm">
                {dish.name} · {rupees(dish.price)}
              </span>
              <span className="flex items-center gap-1">
                {mine.has(dish.dish_id) && (
                  <>
                    <Button
                      size="icon"
                      variant="outline"
                      aria-label={`One less ${dish.name}`}
                      disabled={busy}
                      onClick={() => void setQty(dish.dish_id, mine.get(dish.dish_id)! - 1)}
                    >
                      <Minus className="size-4" />
                    </Button>
                    <span className="w-6 text-center text-sm">{mine.get(dish.dish_id)}</span>
                  </>
                )}
                <Button
                  size="icon"
                  variant="outline"
                  aria-label={`Add ${dish.name}`}
                  disabled={busy}
                  onClick={() => void setQty(dish.dish_id, (mine.get(dish.dish_id) ?? 0) + 1)}
                >
                  <Plus className="size-4" />
                </Button>
              </span>
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
