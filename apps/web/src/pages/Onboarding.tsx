import { ALLERGENS, CITIES, DIETS, type Allergen, type Diet } from '@twiggy/shared';
import { LocateFixed } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Logo } from '../components/Logo';
import { Button, Card, cn, ErrorNote, Field, inputClass } from '../components/ui';
import { api, messageOf } from '../lib/api';
import { useAuth } from '../lib/auth';
import { allergenLabel, DIET_LABELS } from '../lib/format';

const DIET_HINTS: Record<Diet, string> = {
  jain: 'No meat, egg, onion, garlic or potato',
  veg: 'No meat or egg',
  eggetarian: 'Vegetarian and egg',
  nonveg: 'Everything',
};

export function Onboarding() {
  const { me, refresh } = useAuth();
  const navigate = useNavigate();
  const saved = me!.profile;
  const [city, setCity] = useState<string>(saved?.city ?? CITIES[0]);
  const [address, setAddress] = useState(saved?.address_line ?? '');
  const [point, setPoint] = useState<{ lat: number; lng: number } | null>(
    saved ? { lat: saved.lat, lng: saved.lng } : null,
  );
  const [diet, setDiet] = useState<Diet>(saved?.diet ?? 'veg');
  const [allergens, setAllergens] = useState<Allergen[]>(saved?.allergens ?? []);
  const [budget, setBudget] = useState(String(saved?.budget ?? 500));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);

  function locate() {
    setLocating(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setPoint({ lat: coords.latitude, lng: coords.longitude });
        setLocating(false);
      },
      () => {
        setError('Your location could not be read. The city centre will be used.');
        setLocating(false);
      },
    );
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = {
        city,
        address_line: address,
        ...point,
        diet,
        allergens,
        budget: Number(budget),
      };
      await api('/profile', { method: 'PUT', body });
      await refresh();
      await navigate('/');
    } catch (caught) {
      setError(messageOf(caught));
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-lg px-4 py-8">
      <Logo />
      <h1 className="mt-4 text-2xl font-bold">{saved ? 'Your profile' : 'Tell Genie about you'}</h1>
      <p className="mt-1 text-sm text-muted">
        Your diet and allergies are enforced on every order, whoever places it.
      </p>
      <form onSubmit={(e) => void save(e)} className="mt-4 space-y-4">
        <Card className="space-y-3">
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">City</span>
            <select
              className={inputClass}
              value={city}
              name="city"
              onChange={(e) => {
                setCity(e.target.value);
                setPoint(null);
              }}
            >
              {CITIES.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <Field
            label="Delivery address"
            name="address"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="Flat, street, area"
            maxLength={200}
          />
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <Button variant="outline" size="sm" onClick={locate} busy={locating}>
              <LocateFixed className="size-3.5" /> Use my location
            </Button>
            {point ? (
              <>
                <span>
                  Pinned at {point.lat.toFixed(3)}, {point.lng.toFixed(3)}
                </span>
                <Button variant="ghost" size="sm" onClick={() => setPoint(null)}>
                  Use city centre
                </Button>
              </>
            ) : (
              <span>Using the city centre.</span>
            )}
          </div>
        </Card>

        <Card>
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Diet</legend>
            <div className="grid grid-cols-2 gap-2">
              {DIETS.map((value) => (
                <label
                  key={value}
                  className={cn(
                    'cursor-pointer rounded-xl border p-3',
                    diet === value ? 'border-brand-500 bg-brand-50' : 'border-line',
                  )}
                >
                  <input
                    type="radio"
                    name="diet"
                    value={value}
                    checked={diet === value}
                    onChange={() => setDiet(value)}
                    className="sr-only"
                  />
                  <span className="block text-sm font-semibold">{DIET_LABELS[value]}</span>
                  <span className="block text-xs text-muted">{DIET_HINTS[value]}</span>
                </label>
              ))}
            </div>
          </fieldset>
        </Card>

        <Card>
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Allergies</legend>
            <div className="flex flex-wrap gap-2">
              {ALLERGENS.map((allergen) => {
                const on = allergens.includes(allergen);
                return (
                  <button
                    key={allergen}
                    type="button"
                    aria-pressed={on}
                    className={cn(
                      'rounded-full border px-3 py-1.5 text-sm font-medium',
                      on ? 'border-red-300 bg-red-50 text-red-800' : 'border-line',
                    )}
                    onClick={() =>
                      setAllergens((all) =>
                        on ? all.filter((a) => a !== allergen) : [...all, allergen],
                      )
                    }
                  >
                    {allergenLabel(allergen)}
                  </button>
                );
              })}
            </div>
          </fieldset>
        </Card>

        <Card>
          <Field
            label="Usual budget per order (₹)"
            name="budget"
            type="number"
            min={1}
            step={1}
            required
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
            hint="Going over it is allowed: you are simply asked to confirm twice."
          />
        </Card>

        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="flex gap-2">
          <Button type="submit" busy={busy} className="flex-1">
            {saved ? 'Save' : 'Start ordering'}
          </Button>
          {saved && (
            <Button variant="outline" onClick={() => void navigate(-1)}>
              Back
            </Button>
          )}
        </div>
      </form>
    </main>
  );
}
