import { useEffect, useMemo, useState, type ReactNode } from 'react';
import * as api from '../api/client';
import { SessionExpiredError } from '../api/errors';
import { AuthContext, type Auth } from './useAuth';

type Session = Pick<Auth, 'status' | 'user' | 'expired' | 'hasLeft' | 'error'>;

const LOADING: Session = {
  status: 'loading',
  user: null,
  expired: false,
  hasLeft: false,
  error: null,
};
const LOGGED_OUT: Session = { ...LOADING, status: 'ready' };

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>(LOADING);
  const [attempt, setAttempt] = useState(0);

  useEffect(
    () =>
      api.setSessionExpiredHandler(() =>
        setSession((before) => ({
          ...LOGGED_OUT,
          // A page may still be asking for something while its user logs out.
          expired: !before.hasLeft && (before.user !== null || before.expired),
          hasLeft: before.hasLeft,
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
        setSession((before) => ({ ...before, hasLeft: true }));
        try {
          await api.logout();
        } catch (error) {
          // Already logged out is what we wanted.
          if (!(error instanceof SessionExpiredError)) {
            setSession((before) => ({ ...before, hasLeft: false }));
            throw error;
          }
        }
        setSession({ ...LOGGED_OUT, hasLeft: true });
      },
    }),
    [session],
  );

  return <AuthContext value={auth}>{children}</AuthContext>;
}
