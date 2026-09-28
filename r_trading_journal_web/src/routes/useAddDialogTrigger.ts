import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * Converts a `?action=add` search param into a local boolean state trigger.
 * This avoids a timing race: child components call `onAddDialogClose` on mount
 * (when their internal dialog state is still `false`), which must be a plain
 * React setState — not a router `setSearchParams` call — so it batches
 * correctly with the child's own `setIsDialogOpen(true)`.
 */
export function useAddDialogTrigger() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [trigger, setTrigger] = useState(false);

  useEffect(() => {
    if (searchParams.get('action') === 'add') {
      setTrigger(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  return { openAddDialog: trigger, onAddDialogClose: () => setTrigger(false) };
}
