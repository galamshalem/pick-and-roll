import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { getHealth } from '../api/client';
import { useLoad } from '../lib/useLoad';

/** Says on every page that these aren't today's real games. Nothing with real games. */
export function SampleSign() {
  const { data, error, refresh } = useLoad(getHealth);
  const { pathname } = useLocation();

  // The backend may have been switched while the user was away.
  useEffect(() => {
    const ask = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    window.addEventListener('focus', ask);
    document.addEventListener('visibilitychange', ask);
    return () => {
      window.removeEventListener('focus', ask);
      document.removeEventListener('visibilitychange', ask);
    };
  }, [refresh]);

  if (error !== null || data?.sample_data !== true) return null;
  return (
    <aside className="sample-sign" aria-label="About these games">
      <p>
        <strong>Sample games</strong> Real games moved to the days around today.
        {(pathname === '/login' || pathname === '/register') &&
          ' This version has its own accounts.'}
      </p>
    </aside>
  );
}
