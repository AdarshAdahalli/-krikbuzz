import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, LogOut, Menu, Radio, Trophy, X } from 'lucide-react';
import { BrandLogo } from '../common/BrandLogo';
import { ConnectionBadge, LiveStreamStatusBadge } from '../common/ConnectionBadge';
import { useBackendHealth } from '../../hooks/useBackendHealth';
import { useAppStore } from '../../store/useAppStore';
import { useAuthStore } from '../../store/useAuthStore';
import { useMatchStore } from '../../store/useMatchStore';

const NAV_ITEMS = [
  { to: '/match/demo', label: 'Live Match', icon: Radio },
  { to: '/leaderboard', label: 'Leaderboard', icon: Trophy },
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'F';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

export function AppLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const isMatchDetailRoute = location.pathname.startsWith('/match/');
  const isLeaderboardRoute = location.pathname === '/leaderboard';

  const { connectionState, refetch, isFetching } = useBackendHealth();
  const wsStatus = useMatchStore((s) => s.connectionStatus);

  const isMobileNavOpen = useAppStore((s) => s.isMobileNavOpen);
  const toggleMobileNav = useAppStore((s) => s.toggleMobileNav);
  const setMobileNavOpen = useAppStore((s) => s.setMobileNavOpen);
  const user = useAuthStore((s) => s.user);
  const clearSession = useAuthStore((s) => s.clearSession);

  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);

  useEffect(() => {
    setMobileNavOpen(false);
    setIsUserMenuOpen(false);
  }, [location.pathname, setMobileNavOpen]);

  function handleLogout() {
    clearSession();
    setMobileNavOpen(false);
    setIsUserMenuOpen(false);
    navigate('/');
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#080F1E] text-[#F8FAFC]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-[#20D995] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-[#080F1E]"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-40 border-b border-[#26364D]/80 bg-[#080F1E]/92 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-3 px-3 sm:h-16 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-4 lg:gap-6">
            <Link
              to="/"
              className="flex shrink-0 items-center gap-2.5 text-[#F8FAFC] transition hover:opacity-90"
            >
              <BrandLogo className="h-8 w-8 shrink-0 sm:h-9 sm:w-9" />
              <span className="whitespace-nowrap text-base font-bold tracking-tight sm:text-lg">
                Krikbuzz <span className="text-[#20D995]">Live</span>
              </span>
            </Link>

            <nav aria-label="Primary navigation" className="hidden items-center gap-1 md:flex">
              {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  className={({ isActive }) =>
                    `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                      isActive
                        ? 'bg-[#20D995]/12 text-[#20D995]'
                        : 'text-[#94A3B8] hover:bg-[#152238] hover:text-[#F8FAFC]'
                    }`
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="whitespace-nowrap">{label}</span>
                </NavLink>
              ))}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-2.5 sm:gap-3">
            {isMatchDetailRoute ? null : isLeaderboardRoute ? (
              <LiveStreamStatusBadge status={wsStatus} />
            ) : (
              <ConnectionBadge
                state={connectionState}
                onRetry={() => void refetch()}
                isFetching={isFetching}
                compact
              />
            )}

            <div className="hidden items-center gap-2 md:flex">
              {user ? (
                <div className="relative">
                  <button
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={isUserMenuOpen}
                    onClick={() => setIsUserMenuOpen((v) => !v)}
                    className="inline-flex items-center gap-2 rounded-lg border border-[#26364D] bg-[#0F192B] px-2.5 py-1.5 text-sm font-medium text-[#F8FAFC] transition hover:border-[#20D995]/40"
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#20D995]/15 text-[11px] font-bold text-[#20D995]">
                      {getInitials(user.name)}
                    </span>
                    <span className="max-w-[120px] truncate">{user.name}</span>
                    <ChevronDown className="h-3.5 w-3.5 text-[#94A3B8]" aria-hidden="true" />
                  </button>

                  {isUserMenuOpen && (
                    <div
                      role="menu"
                      className="absolute right-0 mt-2 w-48 rounded-xl border border-[#26364D] bg-[#152238] p-1.5 shadow-xl shadow-black/40"
                    >
                      <div className="border-b border-[#26364D] px-3 py-2">
                        <p className="truncate text-sm font-semibold text-[#F8FAFC]">{user.name}</p>
                        <p className="text-[11px] font-medium uppercase tracking-wider text-[#20D995]">
                          {user.role}
                        </p>
                      </div>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={handleLogout}
                        className="mt-1 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-[#F8FAFC] transition hover:bg-[#0F192B]"
                      >
                        <LogOut className="h-4 w-4 text-[#94A3B8]" aria-hidden="true" />
                        Logout
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <Link
                    to="/login"
                    className="rounded-lg px-3 py-1.5 text-sm font-medium text-[#94A3B8] transition hover:bg-[#152238] hover:text-[#F8FAFC]"
                  >
                    Login
                  </Link>
                  <Link
                    to="/signup"
                    className="rounded-lg bg-[#20D995] px-3.5 py-1.5 text-sm font-semibold text-[#080F1E] transition hover:bg-[#20D995]/90"
                  >
                    Sign Up
                  </Link>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={toggleMobileNav}
              aria-expanded={isMobileNavOpen}
              aria-controls="mobile-navigation"
              aria-label={isMobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#26364D] bg-[#0F192B] text-[#F8FAFC] transition hover:border-[#20D995]/50 md:hidden"
            >
              {isMobileNavOpen ? (
                <X className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Menu className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {isMobileNavOpen && (
          <nav
            id="mobile-navigation"
            aria-label="Mobile navigation"
            className="border-t border-[#26364D] bg-[#0F192B] px-4 py-3 md:hidden"
          >
            <ul className="space-y-1">
              {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
                <li key={to}>
                  <NavLink
                    to={to}
                    className={({ isActive }) =>
                      `flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                        isActive
                          ? 'bg-[#20D995]/12 text-[#20D995]'
                          : 'text-[#94A3B8] hover:bg-[#152238] hover:text-[#F8FAFC]'
                      }`
                    }
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    {label}
                  </NavLink>
                </li>
              ))}
            </ul>
            <div className="mt-3 border-t border-[#26364D] pt-3">
              {user ? (
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#20D995]/15 text-xs font-bold text-[#20D995]">
                      {getInitials(user.name)}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[#F8FAFC]">{user.name}</p>
                      <p className="text-[11px] font-medium uppercase text-[#20D995]">
                        {user.role}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#26364D] bg-[#152238] px-3 py-2 text-xs font-semibold text-[#F8FAFC] transition hover:border-[#20D995]/40"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    Logout
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <Link
                    to="/login"
                    className="rounded-lg border border-[#26364D] bg-[#152238] px-3 py-2.5 text-center text-sm font-medium text-[#F8FAFC] transition hover:border-[#20D995]/40"
                  >
                    Login
                  </Link>
                  <Link
                    to="/signup"
                    className="rounded-lg bg-[#20D995] px-3 py-2.5 text-center text-sm font-semibold text-[#080F1E] transition hover:bg-[#20D995]/90"
                  >
                    Sign Up
                  </Link>
                </div>
              )}
            </div>
          </nav>
        )}
      </header>

      <main
        id="main-content"
        className="mx-auto w-full max-w-[1440px] flex-1 px-3 py-4 sm:px-6 sm:py-6 lg:px-8"
      >
        <Outlet />
      </main>

      <footer className="border-t border-[#26364D]/60 bg-[#080F1E]">
        <div className="mx-auto flex max-w-[1440px] flex-col items-center justify-between gap-1.5 px-4 py-4 text-xs text-[#94A3B8] sm:flex-row sm:px-6 lg:px-8">
          <p className="font-medium text-[#F8FAFC]">Krikbuzz Live</p>
          <p>Real-time T20 scoring, over predictions &amp; live standings</p>
        </div>
      </footer>
    </div>
  );
}
