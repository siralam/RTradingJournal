import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { AlwaysVisibleAmounts } from '../../../masking-context';
import { getDemoQueryClient } from './demoQueries';

/**
 * Wraps a front page picture's components: they get the demo account's
 * ONE shared query cache (never the server), and amounts are always shown
 * (the demo is not the visitor's money, so privacy mode does not hide it).
 */
export function DemoData({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={getDemoQueryClient()}>
      <AlwaysVisibleAmounts>{children}</AlwaysVisibleAmounts>
    </QueryClientProvider>
  );
}
