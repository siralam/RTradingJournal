import { firstScreenFiles, PAGE_FILES_DATA_ID } from './routes/firstScreen';
import { hasStoredSession } from './utils/storedSession';

// A tiny second start script, run BEFORE the main file (an `async` script
// put in index.html at build time by `src/buildPlugins/pageFilesPlugin.ts`).
// It asks the browser for this visit's first page files now, so they
// download while the main file is still arriving, instead of after it.
// `main.tsx` then loads the same files, which by then are here or on the way.
//
// It must not import the page loaders (the build checks this): it only
// reads the file list the build wrote into index.html. Any problem here
// only loses the head start, so it is ignored.
try {
  const data = document.getElementById(PAGE_FILES_DATA_ID)?.textContent;
  const files = data
    ? (JSON.parse(data) as Partial<Record<string, string[]>>)
    : {};
  for (const key of firstScreenFiles(
    window.location.pathname,
    hasStoredSession(),
  )) {
    for (const file of files[key] ?? []) {
      const link = document.createElement('link');
      if (file.endsWith('.css')) {
        link.rel = 'preload';
        link.as = 'style';
      } else {
        link.rel = 'modulepreload';
      }
      // The same request mode Vite uses when it loads these files, or the
      // browser would not reuse what was preloaded.
      link.crossOrigin = '';
      link.href = file;
      document.head.appendChild(link);
    }
  }
} catch {
  // No head start; main.tsx still loads the page.
}
