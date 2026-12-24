import { Navigate, Outlet, useLocation } from 'react-router';
import { Court } from '../components/Court';
import { ErrorNotice } from '../components/ErrorNotice';
import { Loading } from '../components/Loading';
import { useAuth } from './useAuth';

export function RequireAuth() {
  const { status, user } = useAuth();
  const { pathname, search } = useLocation();
  if (status !== 'ready') return <SessionCheck />;
  if (!user) return <Navigate to="/login" replace state={{ from: pathname + search }} />;
  return <Outlet />;
}

export function PublicOnly() {
  const { status, user } = useAuth();
  const { state } = useLocation();
  if (status !== 'ready') return <SessionCheck />;
  if (user) return <Navigate to={(state as { from?: string } | null)?.from ?? '/'} replace />;
  return <Outlet />;
}

function SessionCheck() {
  const { status, error, retry } = useAuth();
  return (
    <Court>
      <main className="page">
        {status === 'error' ? (
          <ErrorNotice error={error} onRetry={retry} />
        ) : (
          <Loading label="Checking your session" />
        )}
      </main>
    </Court>
  );
}
