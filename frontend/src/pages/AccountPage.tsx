import { useState } from 'react';
import { Link } from 'react-router';
import { listMyPicks } from '../api/client';
import { describeError } from '../api/errors';
import { useAuth } from '../auth/useAuth';
import { PasswordForm } from '../components/PasswordForm';
import { WayBack } from '../components/WayBack';
import { formatCount } from '../lib/botReport';
import { formatLocalDate } from '../lib/dates';
import { useLoad } from '../lib/useLoad';

// The totals are about all picks, so the shortest page is enough.
const loadTotals = (signal: AbortSignal) => listMyPicks({ limit: 1, offset: 0 }, signal);

export function AccountPage() {
  const { user } = useAuth();
  const { data: picks, error, refresh } = useLoad(loadTotals);
  // Only for the moment between logging out and the login page.
  if (!user) return null;
  const waiting = error === null ? 'Loading…' : 'Not available';

  return (
    <>
      <title>My account | Pick & Roll</title>
      <div className="hero">
        <WayBack />
        <h1>My account</h1>
      </div>
      <div className="account-page">
        <section className="board" aria-labelledby="account-details">
          <h2 id="account-details">Your details</h2>
          <dl className="details">
            <div>
              <dt>Username</dt>
              <dd>{user.username}</dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>{user.email ?? 'None'}</dd>
            </div>
            <div>
              <dt>Joined</dt>
              <dd>{formatLocalDate(user.created_at)}</dd>
            </div>
            <div>
              <dt>Total points</dt>
              <dd>{picks ? formatCount(picks.points) : waiting}</dd>
            </div>
            <div>
              <dt>Locked picks</dt>
              <dd>{picks ? formatCount(picks.total) : waiting}</dd>
            </div>
          </dl>
          {!picks && error !== null && (
            <div className="details-problem" role="alert">
              <p>Your points and picks didn't load. {describeError(error)}</p>
              <button type="button" className="button" onClick={() => void refresh()}>
                Try again
              </button>
            </div>
          )}
          <div className="details-actions">
            <Link to="/picks">See my picks</Link>
          </div>
        </section>
        <LogOut username={user.username} />
        <section className="board account-password" aria-labelledby="account-password">
          <h2 id="account-password">Change password</h2>
          <p>Keep it somewhere safe: a forgotten password can't be reset.</p>
          <PasswordForm email={user.email} />
        </section>
      </div>
    </>
  );
}

function LogOut({ username }: { username: string }) {
  const { logout } = useAuth();
  const [isLeaving, setIsLeaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function leave() {
    if (isLeaving) return;
    setIsLeaving(true);
    setProblem(null);
    try {
      await logout();
    } catch (error) {
      setProblem(`You are still logged in. ${describeError(error)}`);
      setIsLeaving(false);
    }
  }

  return (
    <section className="board account-leave" aria-labelledby="account-leave">
      <h2 id="account-leave">Log out</h2>
      <p>
        You are logged in as <b>{username}</b> in this browser.
      </p>
      {problem && (
        <p className="leave-problem" role="alert">
          {problem}
        </p>
      )}
      <button
        type="button"
        className="button"
        aria-disabled={isLeaving}
        onClick={() => void leave()}
      >
        {isLeaving ? 'Logging out…' : 'Log out'}
      </button>
    </section>
  );
}
