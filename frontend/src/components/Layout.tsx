import { useState } from 'react';
import { NavLink, Outlet } from 'react-router';
import { describeError } from '../api/errors';
import { useAuth } from '../auth/useAuth';
import { Logo } from './Logo';
import type { LayoutContext } from './useLayout';

export function Layout() {
  const { user, logout } = useAuth();
  const [choices, setChoices] = useState<LayoutContext['choices']>({});
  const [today, setToday] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function handleLogout() {
    setLeaving(true);
    setProblem(null);
    try {
      await logout();
    } catch (error) {
      setProblem(`You are still logged in. ${describeError(error)}`);
      setLeaving(false);
    }
  }

  const context: LayoutContext = {
    choices,
    choose: (gameId, side) => setChoices((before) => ({ ...before, [gameId]: side })),
    today,
    setToday,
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
              Tonight
            </NavLink>
            <NavLink to="/picks">My picks</NavLink>
          </nav>
          <div className="account">
            <span className="account-name">{user?.username}</span>
            <button
              type="button"
              className="link-button"
              disabled={leaving}
              onClick={() => void handleLogout()}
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
      <main id="main" className="page" tabIndex={-1}>
        <Outlet context={context} />
      </main>
    </>
  );
}
