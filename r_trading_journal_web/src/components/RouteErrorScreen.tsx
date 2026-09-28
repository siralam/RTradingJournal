import { useEffect } from 'react';
import { useRouteError } from 'react-router-dom';
import { ErrorState } from './ErrorState';

/**
 * The router's error page: a page failed to draw, or its file could not be
 * downloaded (and reloading once did not help). "Try again" reloads the
 * whole app, which fixes both when the cause has gone away.
 */
export function RouteErrorScreen() {
  const error = useRouteError();
  useEffect(() => {
    // Keep the cause visible to a developer (and in any error report).
    console.error(error);
  }, [error]);
  return (
    <div className="min-h-screen flex items-center justify-center bg-bg-page px-4">
      <ErrorState onRetry={() => window.location.reload()} />
    </div>
  );
}
