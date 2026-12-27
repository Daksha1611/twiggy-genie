/** The frame of every signed-in page: the header with the user's rules, and the way around. */
import {
  FlaskConical,
  LogOut,
  MessageCircle,
  Plug,
  ReceiptText,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router';
import { useAuth } from '../lib/auth';
import { EventsProvider } from '../lib/events';
import { allergenLabel, DIET_LABELS } from '../lib/format';
import { Logo } from './Logo';
import { Badge, Button, cn } from './ui';

const PAGES: [to: string, label: string, icon: LucideIcon][] = [
  ['/', 'Chat', MessageCircle],
  ['/orders', 'Orders', ReceiptText],
  ['/group', 'Group', Users],
  ['/connect', 'Connect', Plug],
  ['/evals', 'Evals', FlaskConical],
];

function Nav({ className, stacked }: { className?: string; stacked?: boolean }) {
  return (
    <nav className={className} aria-label="Main">
      {PAGES.map(([to, label, Icon]) => (
        <NavLink
          key={to}
          to={to}
          end
          className={({ isActive }) =>
            cn(
              'flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold',
              stacked && 'flex-1 flex-col gap-0.5 rounded-none py-1.5 text-[11px]',
              isActive ? 'text-brand-700' : 'text-muted hover:text-ink',
              isActive && !stacked && 'bg-brand-50',
            )
          }
        >
          <Icon className="size-4" aria-hidden />
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

export function Layout() {
  const { me, logout } = useAuth();
  const navigate = useNavigate();
  const profile = me!.profile!;

  return (
    <EventsProvider>
      <div className="flex h-dvh flex-col">
        <header className="border-b border-line bg-white">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 lg:px-4">
            <Link to="/">
              <Logo />
            </Link>
            {/* On a phone the rules take a line of their own, so none is cut off. */}
            <Link
              to="/onboarding"
              className="order-last flex w-full flex-wrap items-center gap-1.5 sm:order-none sm:w-auto sm:min-w-0 sm:flex-1"
              title="Edit your profile"
              data-testid="profile-badges"
            >
              <Badge className="bg-line text-ink">{profile.city}</Badge>
              <Badge className="bg-green-50 text-green-800">{DIET_LABELS[profile.diet]}</Badge>
              {profile.allergens.map((allergen) => (
                <Badge key={allergen} className="bg-red-50 text-red-700">
                  No {allergenLabel(allergen).toLowerCase()}
                </Badge>
              ))}
            </Link>
            <Nav className="hidden gap-1 md:flex" />
            <Button
              variant="ghost"
              className="ml-auto sm:ml-0"
              size="icon"
              aria-label="Sign out"
              title="Sign out"
              onClick={() => void logout().then(() => navigate('/login'))}
            >
              <LogOut className="size-4" />
            </Button>
          </div>
        </header>
        <main className="flex min-h-0 flex-1 flex-col">
          <Outlet />
        </main>
        <Nav className="flex border-t border-line bg-white md:hidden" stacked />
      </div>
    </EventsProvider>
  );
}

/** For pages that are one scrolling column. */
export function Page({
  title,
  intro,
  children,
}: {
  title: string;
  intro?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl space-y-4 px-4 py-6">
        <div>
          <h1 className="text-2xl font-bold">{title}</h1>
          {intro && <p className="mt-1 text-sm text-muted">{intro}</p>}
        </div>
        {children}
      </div>
    </div>
  );
}
