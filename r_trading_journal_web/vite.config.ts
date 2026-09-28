/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';
import { execFileSync } from 'node:child_process';
import pkg from './package.json';
import { parseBuildStamp } from './src/utils/appVersion';
import {
  pageFilesPlugin,
  START_FIRST_PAGE_MODULE,
} from './src/buildPlugins/pageFilesPlugin';

/**
 * The build identity baked into the bundle: UTC `YYYYMMDDHHmm` of the commit
 * this build came from. See `src/utils/appVersion.ts` for why it is the commit
 * time rather than the build or deploy clock.
 *
 * There is deliberately NO fallback value. CI passes `VITE_BUILD_STAMP` (from
 * the parent repo's release commit, which is the release identity because it
 * moves for backend-only changes too); outside CI — a local dev server, or a
 * `docker compose build` run on the box — we read the local git commit, which
 * is a real identity rather than an invented one. If neither is available this
 * THROWS and the build fails, because shipping a bundle that cannot say which
 * commit it is defeats the point of showing a version at all.
 *
 * Caveat worth knowing when reading a locally-derived stamp: it names the last
 * commit, so a dirty working tree reports the commit it was built on top of,
 * not the uncommitted changes.
 */
function resolveBuildStamp(): string {
  const fromCi = process.env.VITE_BUILD_STAMP;
  if (fromCi !== undefined && fromCi !== '') {
    // Validated with the SAME parser the app uses, so a malformed CI value
    // fails here — at build time, loudly — instead of at render time.
    return parseBuildStamp(fromCi).stamp;
  }

  let fromGit: string;
  try {
    fromGit = execFileSync(
      'git',
      ['show', '-s', '--format=%cd', '--date=format-local:%Y%m%d%H%M', 'HEAD'],
      { cwd: __dirname, env: { ...process.env, TZ: 'UTC' }, encoding: 'utf8' },
    ).trim();
  } catch (cause) {
    throw new Error(
      'Cannot determine a build stamp: VITE_BUILD_STAMP is unset and git is unavailable. ' +
        'Set VITE_BUILD_STAMP to the UTC YYYYMMDDHHmm of the commit being built ' +
        '(see DEPLOY.md).',
      { cause },
    );
  }
  return parseBuildStamp(fromGit).stamp;
}

export default defineConfig({
  plugins: [tailwindcss(), react(), pageFilesPlugin()],
  // The version series the footer prints comes from package.json, so the
  // version is bumped in exactly one place. A `define` rather than an import
  // keeps the rest of package.json (dependency list and all) out of the bundle.
  define: {
    __APP_PACKAGE_VERSION__: JSON.stringify(pkg.version),
    __APP_BUILD_STAMP__: JSON.stringify(resolveBuildStamp()),
  },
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
    outDir: 'build',
    rollupOptions: {
      input: {
        index: path.resolve(__dirname, 'index.html'),
        // Its own small file, run before the main one (see pageFilesPlugin).
        startFirstPage: path.resolve(__dirname, START_FIRST_PAGE_MODULE),
      },
    },
  },
  server: {
    port: 3000,
    open: true,
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/setupTests.ts'],
    css: true,
    include: [
      'src/**/*.{test,spec}.{ts,tsx}',
      'admin/src/**/*.{test,spec}.{ts,tsx}',
      // Local ESLint rules (plain JS, outside the app source trees).
      'eslint-rules/**/*.{test,spec}.mjs',
    ],
  },
});
