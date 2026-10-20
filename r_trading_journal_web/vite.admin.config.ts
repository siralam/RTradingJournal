import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';

// Second app in this repo: the admin console. It has
// its own Vite root (`admin/`), entry HTML, and output directory so its
// module graph is fully separate from the user app's — the user bundle
// structurally contains zero admin bytes (enforced by
// `npm run verify:bundle-isolation`). Shared code (design system, api
// client, auth, i18n) is imported from `src/` via the `@` alias.
//
// Why: this is about packaging, not access control (AdminGuard is the real
// gate). Admin endpoint strings and `admin.*` translations in every user's JS
// would be free reconnaissance. Rejected: lazy-chunking inside the user app (the
// "admin never enters the main chunk" rule would break silently in a normal
// refactor, and the main bundle would still name the chunk); a separate repo,
// backend and auth (it would copy the data layer and add a second, weaker
// login system for a one-admin app). The admin app uses the SAME JWT auth, so
// the auth hardening applies to it too. Accepted: the signup flow is technically
// reachable on the admin origin; it only creates a normal user with no role who
// sees a dead-end screen, and the Caddy knock-gate hides the origin anyway.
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
