import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigationType } from 'react-router';
import { describeError } from '../api/errors';
import { useAuth } from '../auth/useAuth';
import { useServerToday } from '../lib/useServerToday';
import { Court } from './Court';
import { Logo } from './Logo';
import { TradeNews } from './TradeNews';
import type { LayoutContext } from './useLayout';

export function Layout() {
  const { user, logout } = useAuth();
  const [choices, setChoices] = useState<LayoutContext['choices']>({});
  const { today, setToday } = useServerToday();
  const [leaving, setLeaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // A link to another page starts at its top. Going back is left to the browser, and an address
  // with a #game is handled by the day's page.
  const { pathname, search, hash } = useLocation();
  // The games of a team are a page of their own at Vote's address.
  const team = new URLSearchParams(search).get('team');
  const navigation = useNavigationType();
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (navigation !== 'PUSH' || hash) return;
    window.scrollTo(0, 0);
    mainRef.current?.focus({ preventScroll: true });
    // Only a new page counts, not a new day or filter on the same one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, team]);

  async function leave() {
    setLeaving(true);
    setProblem(null);
    try {
      await logout();
    } catch (error) {
      setProblem(`You are still logged in. ${describeError(error)}`);
      setLeaving(false);
      window.scrollTo(0, 0);
    }
  }

  const context: LayoutContext = {
    choices,
    choose: (gameId, side) => setChoices((before) => ({ ...before, [gameId]: side })),
    today,
    setToday,
    leaving,
    leave,
  };

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="top">
        <div className="top-inner">
          <Logo />
          <nav aria-label="Main">
            <NavLink to="/" end>
              Vote
            </NavLink>
            <NavLink to="/recap">Recap</NavLink>
            <NavLink to="/teams">Teams</NavLink>
            {/* My stats and My points open from My picks and have no item of their own. */}
            <Link
              to="/picks"
              aria-current={
                pathname === '/picks'
                  ? 'page'
                  : pathname === '/stats' || pathname === '/points'
                    ? 'true'
                    : undefined
              }
            >
              My picks
            </Link>
            <NavLink to="/leagues">Leagues</NavLink>
          </nav>
          <div className="account">
            <NavLink to="/account" aria-label={`My account: ${user?.username}`}>
              <span className="account-name">{user?.username}</span>
              <span className="account-short">Account</span>
            </NavLink>
            <button
              type="button"
              className="link-button"
              disabled={leaving}
              onClick={() => void leave()}
            >
              Log out
            </button>
          </div>
        </div>
        {problem && (
          <p className="top-problem" role="alert">
            {problem}
          </p>
        )}
      </header>
      <Court>
        <main ref={mainRef} id="main" className="page" tabIndex={-1}>
          <Outlet context={context} />
        </main>
      </Court>
      {/* A key, so that nothing of one person stays for the next. */}
      <TradeNews key={user?.username} />
    </>
  );
}
