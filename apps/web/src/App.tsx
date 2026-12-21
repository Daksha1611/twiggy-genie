import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { Layout } from './components/Layout';
import { ErrorNote, Loading } from './components/ui';
import { AuthProvider, useAuth } from './lib/auth';
import { Login, Signup } from './pages/AuthPages';
import { Chat } from './pages/Chat';
import { Connect } from './pages/Connect';
import { Evals } from './pages/Evals';
import { Onboarding } from './pages/Onboarding';
import { Orders } from './pages/Orders';

/** Only for a signed-in user; `profile` also for one who has told us about themselves. */
function Guard({ children, profile }: { children: ReactNode; profile?: boolean }) {
  const { me, loading, error, refresh } = useAuth();
  if (loading) {
    return (
      <div className="mx-auto max-w-lg p-8">
        <Loading />
      </div>
    );
  }
  if (error) {
    return (
      <div className="mx-auto max-w-lg p-8">
        <ErrorNote onRetry={() => void refresh()}>{error}</ErrorNote>
      </div>
    );
  }
  if (!me) return <Navigate to="/login" replace />;
  if (profile && !me.profile) return <Navigate to="/onboarding" replace />;
  return children;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/signup" element={<Signup />} />
      <Route
        path="/onboarding"
        element={
          <Guard>
            <Onboarding />
          </Guard>
        }
      />
      <Route
        element={
          <Guard profile>
            <Layout />
          </Guard>
        }
      >
        <Route path="/" element={<Chat />} />
        <Route path="/orders" element={<Orders />} />
        <Route path="/connect" element={<Connect />} />
        <Route path="/evals" element={<Evals />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  );
}
