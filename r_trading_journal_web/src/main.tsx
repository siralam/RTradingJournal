import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { createQueryClient } from './queryClient';
import App from './App.tsx';
import { hasStoredSession } from './utils/storedSession';
import { firstScreenPages } from './routes/pageLoaders';

// Design-system fonts — self-hosted via @fontsource. Inter for UI text,
// JetBrains Mono for ticker / price / quantity rendering.
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/600.css';
import '@fontsource/jetbrains-mono/700.css';

import './styles/globals.css';

import './i18n';

const queryClient = createQueryClient();

// Wait for the first screen's page file(s) BEFORE the first draw, so the
// first screen shows at once instead of a loading screen and then the page.
// `startFirstPage.ts` has already started these downloads; this joins them.
// A failed download still draws the app: the page then tries again, and
// shows the error page if it still cannot load.
const firstPages = firstScreenPages(
  window.location.pathname,
  hasStoredSession(),
);
void Promise.allSettled(firstPages.map((page) => page.load())).then(() => {
  createRoot(document.getElementById('root')!).render(
    <QueryClientProvider client={queryClient}>
      <App />
      <ReactQueryDevtools initialIsOpen={false} />
    </QueryClientProvider>,
  );
});
