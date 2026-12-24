import { useEffect, useMemo, useState, type ReactNode } from 'react';
import * as api from '../api/client';
import { SessionExpiredError } from '../api/errors';
import { AuthContext, type Auth } from './useAuth';

type Session = Pick<Auth, 'status' | 'user' | 'expired' | 'error'>;

const LOADING: Session = { status: 'loading', user: null, expired: false, error: null };
const LOGGED_OUT: Session = { status: 'ready', user: null, expired: false, error: null };

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>(LOADING);
  const [attempt, setAttempt] = useState(0);

  useEffect(
    () =>
      api.setSessionExpiredHandler(() =>
        setSession((before) => ({
          ...LOGGED_OUT,
          expired: before.user !== null || before.expired,
        })),
      ),
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    api.getMe(controller.signal).then(
      (user) => setSession({ ...LOGGED_OUT, user }),
      (error: unknown) => {
        // A 401 is handled above: it only means nobody is logged in.
        if (controller.signal.aborted || error instanceof SessionExpiredError) return;
        setSession({ ...LOADING, status: 'error', error });
      },
    );
    return () => controller.abort();
  }, [attempt]);

  const auth = useMemo<Auth>(
    () => ({
      ...session,
      retry: () => {
        setSession(LOADING);
        setAttempt((n) => n + 1);
      },
      login: async (credentials) => {
        const user = await api.login(credentials);
        setSession({ ...LOGGED_OUT, user });
      },
      register: async (registration) => {
        const user = await api.register(registration);
        setSession({ ...LOGGED_OUT, user });
      },
      logout: async () => {
        try {
          await api.logout();
        } catch (error) {
          // Already logged out is what we wanted.
          if (!(error instanceof SessionExpiredError)) throw error;
        }
        setSession(LOGGED_OUT);
      },
    }),
    [session],
  );

  return <AuthContext value={auth}>{children}</AuthContext>;
}
