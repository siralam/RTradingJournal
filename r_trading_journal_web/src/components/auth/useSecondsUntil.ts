import { useEffect, useState } from 'react';

/**
 * Whole seconds left until `deadlineMs` (a `Date.now()`-style time), or 0
 * when there is no deadline or it has passed. Re-counts every second.
 *
 * It keeps the absolute deadline, not a counter: browsers slow down timers
 * in background tabs, and a counter that goes down by one each tick would
 * then show more time left than there really is.
 *
 * `Date.now()` is read inside the effect, not during render (React 19's hook
 * rules flag impure reads during render). The cost: the first render after a
 * new deadline still returns the old value, so a click handler that must
 * not run twice should check the deadline itself.
 */
export function useSecondsUntil(deadlineMs: number | null): number {
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (deadlineMs === null) {
      setSecondsLeft(0);
      return;
    }
    const update = () => {
      setSecondsLeft(Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000)));
    };
    update();
    const id = window.setInterval(update, 1_000);
    return () => window.clearInterval(id);
  }, [deadlineMs]);

  return secondsLeft;
}
