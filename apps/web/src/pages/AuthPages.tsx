import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { Logo } from '../components/Logo';
import { Button, Card, ErrorNote, Field } from '../components/ui';
import { api, messageOf } from '../lib/api';
import { useAuth } from '../lib/auth';

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-4 px-4 py-8">
      <div className="flex flex-col items-center gap-2 text-center">
        <Logo />
        <p className="text-sm text-muted">Order food by saying what you feel like.</p>
      </div>
      <Card className="p-6">
        <h1 className="mb-4 text-xl font-bold">{title}</h1>
        {children}
      </Card>
    </main>
  );
}

/** Both forms: send, ask who is signed in now, and go on. */
function useSubmit(path: string, next: string) {
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = Object.fromEntries(new FormData(event.currentTarget));
      await api(path, { method: 'POST', body });
      await refresh();
      await navigate(next);
    } catch (caught) {
      setError(messageOf(caught));
      setBusy(false);
    }
  }
  return { busy, error, submit };
}

export function Login() {
  const { me } = useAuth();
  const { busy, error, submit } = useSubmit('/auth/login', '/');
  if (me && !busy) return <Navigate to="/" replace />;
  return (
    <Frame title="Sign in">
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        <Field label="Email" name="email" type="email" autoComplete="email" required />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
        {error && <ErrorNote>{error}</ErrorNote>}
        <Button type="submit" className="w-full" busy={busy}>
          Sign in
        </Button>
      </form>
      <p className="mt-4 text-center text-sm text-muted">
        New here?{' '}
        <Link to="/signup" className="font-semibold text-brand-700">
          Create an account
        </Link>
      </p>
    </Frame>
  );
}

export function Signup() {
  const { me } = useAuth();
  const { busy, error, submit } = useSubmit('/auth/signup', '/onboarding');
  if (me && !busy) return <Navigate to="/" replace />;
  return (
    <Frame title="Create an account">
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        <Field label="Name" name="name" autoComplete="name" maxLength={60} />
        <Field label="Email" name="email" type="email" autoComplete="email" required />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={8}
          required
          hint="At least 8 characters."
        />
        {error && <ErrorNote>{error}</ErrorNote>}
        <Button type="submit" className="w-full" busy={busy}>
          Create account
        </Button>
      </form>
      <p className="mt-4 text-center text-sm text-muted">
        Have an account?{' '}
        <Link to="/login" className="font-semibold text-brand-700">
          Sign in
        </Link>
      </p>
    </Frame>
  );
}
