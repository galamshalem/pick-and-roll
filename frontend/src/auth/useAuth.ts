import { createContext, use } from 'react';
import type { Credentials, Registration, User } from '../api/types';

export interface Auth {
  status: 'loading' | 'error' | 'ready';
  user: User | null;
  /** The session ended by itself, not by logging out. */
  expired: boolean;
  /** Logged out with the button, or about to be. */
  hasLeft: boolean;
  error: unknown;
  retry: () => void;
  login: (credentials: Credentials) => Promise<void>;
  register: (registration: Registration) => Promise<void>;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<Auth | null>(null);

export function useAuth(): Auth {
  const auth = use(AuthContext);
  if (!auth) throw new Error('useAuth needs an AuthProvider');
  return auth;
}
