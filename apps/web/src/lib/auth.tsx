/** Who is signed in. */
import type { Allergen, Diet } from '@twiggy/shared';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';

export interface Profile {
  diet: Diet;
  allergens: Allergen[];
  budget: number;
  city: string;
  address_line: string;
  lat: number;
  lng: number;
}

export interface Me {
  user: { id: string; email: string; name: string };
  profile: Profile | null;
}

interface Auth {
  me: Me | null;
  loading: boolean;
  /** Set when the server could not be asked. */
  error: string | null;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const Context = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(
    () =>
      api<Me>('/me')
        .then(
          (found) => {
            setMe(found);
            setError(null);
          },
          (caught: unknown) => {
            setMe(null);
            const signedOut = caught instanceof ApiError && caught.status === 401;
            setError(signedOut ? null : 'Cannot reach the server.');
          },
        )
        .finally(() => setLoading(false)),
    [],
  );

  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST' });
    setMe(null);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <Context.Provider value={{ me, loading, error, refresh, logout }}>{children}</Context.Provider>
  );
}

export function useAuth(): Auth {
  const auth = useContext(Context);
  if (!auth) throw new Error('No AuthProvider');
  return auth;
}
