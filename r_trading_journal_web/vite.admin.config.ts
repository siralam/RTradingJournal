import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';

// Second app in this repo: the admin console (DECISIONS.md ADR-52). It has
// its own Vite root (`admin/`), entry HTML, and output directory so its
// module graph is fully separate from the user app's — the user bundle
// structurally contains zero admin bytes (enforced by
// `npm run verify:bundle-isolation`). Shared code (design system, api
// client, auth, i18n) is imported from `src/` via the `@` alias.
export default defineConfig({
  root: 'admin',
  // Repo root — .env files (VITE_API_BASE etc.) live there, not in admin/.
  envDir: __dirname,
  // Keep the pre-bundle cache separate from the user app's so both dev
  // servers can run at the same time.
  cacheDir: '../node_modules/.vite-admin',
  // Serve/copy the admin console's own static assets (favicon, PWA icons,
  // manifest) from `admin/public/`. Kept separate from the user app's
  // `public/` so no user-app-only asset (e.g. sample-transactions.csv) leaks
  // into the admin build.
  publicDir: 'public',
  plugins: [tailwindcss(), react()],
  resolve: {
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.json'],
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  optimizeDeps: {
    include: ['date-fns'],
  },
  build: {
    target: 'esnext',
    outDir: '../build-admin',
    emptyOutDir: true,
  },
  server: {
    port: 3002,
    open: true,
    fs: {
      // Dev serves shared modules from ../src (outside the admin root).
      allow: [path.resolve(__dirname)],
    },
  },
});
