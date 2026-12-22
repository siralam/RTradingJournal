import type { HtmlTagDescriptor, Plugin } from 'vite';
import { PAGE_FILES_DATA_ID, type PageFileKey } from '../routes/firstScreen';

/**
 * BUILD-TIME ONLY (used by vite.config.ts, never by the app).
 *
 * The app is split into page files (`src/routes/pageLoaders.ts`). This
 * plugin, on every production build:
 *
 * 1. Checks the split: no page may be in the main file (one stray import
 *    would silently put it back), and every page must have its own file.
 *    A problem FAILS the build.
 * 2. Writes, into index.html, the list of files each first page needs, and
 *    adds the tiny start script (`src/startFirstPage.ts`) first. That script
 *    picks the list for this visit, so those files download together with
 *    the main file instead of after it.
 */

/**
 * The module each page file is built from. Must match the `import()` calls
 * in `pageLoaders.ts` exactly — `checkLoaderImports` fails the build when
 * one is missing on either side.
 */
export const PAGE_FILE_MODULES: Readonly<Record<PageFileKey, string>> = {
  landing: 'src/components/landing/LandingPage.tsx',
  legal: 'src/components/legal/LegalPage.tsx',
  core: 'src/routes/corePages.tsx',
  transactions: 'src/routes/transactionsPage.tsx',
  cashflows: 'src/routes/cashflowsPage.tsx',
  'fx-conversions': 'src/routes/fxConversionsPage.tsx',
  'broker-sync': 'src/components/broker-sync/BrokerSyncPage.tsx',
  import: 'src/components/import/ImportPage.tsx',
  export: 'src/components/export/ExportPage.tsx',
  roadmap: 'src/components/roadmap/RoadmapPage.tsx',
  support: 'src/components/support/SupportPage.tsx',
  tools: 'src/components/tools/ToolsPage.tsx',
  settings: 'src/routes/settingsPages.ts',
  'developer-tools': 'src/components/DeveloperToolsPage.tsx',
};

/** Pages that only exist in a dev build (see `pageLoaders.ts`). */
const DEV_ONLY_PAGES: readonly PageFileKey[] = ['developer-tools'];

export const START_FIRST_PAGE_MODULE = 'src/startFirstPage.ts';
const PAGE_LOADERS_MODULE = 'src/routes/pageLoaders.ts';

/** Vite gives both the root and module ids with forward slashes. */
const inRoot = (root: string, module: string) =>
  `${root.replace(/\/$/, '')}/${module}`;

/**
 * Checks that `pageLoaders.ts` loads exactly the modules listed in
 * `PAGE_FILE_MODULES`: a page loaded there but not listed would escape the
 * split check and the first-screen head start, and a listed page nobody
 * loads is a stale entry. Returns the problems found.
 */
export function checkLoaderImports(
  importedIds: readonly string[],
  root: string,
  devBuild: boolean,
): string[] {
  // A production build drops the dev-only pages' import() entirely.
  const optional = new Set(
    devBuild
      ? []
      : DEV_ONLY_PAGES.map((key) => inRoot(root, PAGE_FILE_MODULES[key])),
  );
  const listed = new Set(
    Object.values(PAGE_FILE_MODULES).map((m) => inRoot(root, m)),
  );
  const imported = new Set(importedIds);
  return [
    ...[...imported]
      .filter((id) => !listed.has(id))
      .map(
        (id) =>
          `${id} is loaded in ${PAGE_LOADERS_MODULE} but missing from PAGE_FILE_MODULES`,
      ),
    ...[...listed]
      .filter((id) => !imported.has(id) && !optional.has(id))
      .map(
        (id) =>
          `${id} is in PAGE_FILE_MODULES but ${PAGE_LOADERS_MODULE} does not load it`,
      ),
  ];
}

/** The parts of a built file (Rollup's output chunk) this plugin reads. */
export interface BuiltChunk {
  fileName: string;
  isEntry: boolean;
  facadeModuleId: string | null;
  imports: string[];
  dynamicImports: string[];
  moduleIds: string[];
  css: string[];
}

export interface PageFilesPlan {
  /** For each page file: the files it needs that the main file does not. */
  files: Partial<Record<PageFileKey, string[]>>;
  startFile: string | null;
  problems: string[];
}

/**
 * Works out the file lists and checks the split. `root` is the project
 * folder (module ids are absolute paths).
 */
export function planPageFiles(
  chunks: readonly BuiltChunk[],
  root: string,
  devBuild: boolean,
): PageFilesPlan {
  const problems: string[] = [];
  const byName = new Map(chunks.map((c) => [c.fileName, c]));
  const abs = (module: string) => inRoot(root, module);
  const startModule = abs(START_FIRST_PAGE_MODULE);

  // Every file `chunk` needs before it can run (its static imports).
  const closure = (chunk: BuiltChunk): BuiltChunk[] => {
    const seen = new Map<string, BuiltChunk>();
    const visit = (c: BuiltChunk) => {
      if (seen.has(c.fileName)) return;
      seen.set(c.fileName, c);
      for (const name of c.imports) {
        const next = byName.get(name);
        if (next) visit(next);
      }
    };
    visit(chunk);
    return [...seen.values()];
  };

  const start = chunks.find(
    (c) => c.isEntry && c.facadeModuleId === startModule,
  );
  const main = chunks.find(
    (c) => c.isEntry && c.facadeModuleId !== startModule,
  );
  if (!main) {
    return { files: {}, startFile: null, problems: ['no main file built'] };
  }
  if (!start) {
    problems.push(`${START_FIRST_PAGE_MODULE} was not built as its own file`);
  } else if (closure(start).some((c) => c.dynamicImports.length > 0)) {
    // A start script that can load pages makes the bundler split the main
    // file into dozens of small pieces (it can no longer count on the main
    // file being there first).
    problems.push(
      `${START_FIRST_PAGE_MODULE} must not import page loaders (it made the main file split apart)`,
    );
  }

  const mainChunks = closure(main);
  const mainFiles = new Set(mainChunks.map((c) => c.fileName));
  const mainCss = new Set(mainChunks.flatMap((c) => c.css));
  const inMain = new Set(mainChunks.flatMap((c) => c.moduleIds));

  const files: PageFilesPlan['files'] = {};
  for (const [key, module] of Object.entries(PAGE_FILE_MODULES) as [
    PageFileKey,
    string,
  ][]) {
    if (inMain.has(abs(module))) {
      problems.push(`${module} is in the main file; it must be its own file`);
      continue;
    }
    const page = chunks.find(
      (c) => !c.isEntry && c.facadeModuleId === abs(module),
    );
    if (!page) {
      if (devBuild || !DEV_ONLY_PAGES.includes(key)) {
        problems.push(
          `${module} has no file of its own (is it still loaded with import()?)`,
        );
      }
      continue;
    }
    const needed = closure(page).filter((c) => !mainFiles.has(c.fileName));
    files[key] = [
      ...needed.map((c) => c.fileName),
      ...new Set(needed.flatMap((c) => c.css).filter((f) => !mainCss.has(f))),
    ];
  }
  return { files, startFile: start?.fileName ?? null, problems };
}

/**
 * The tags added to index.html, at the END of <head>: at the start they
 * would push `<meta charset>` out of the first 1024 bytes, where browsers
 * look for it. The start script is `async`, so it runs as soon as it
 * arrives, wherever it sits: normally before the big main file. Browsers
 * download an `async` script late (low priority), hence `fetchpriority`.
 * If it ever runs later (both files already cached), only the head start
 * is lost. `base` is Vite's
 * public path ('/').
 */
export function pageFilesTags(
  plan: PageFilesPlan,
  base: string,
): HtmlTagDescriptor[] {
  if (!plan.startFile) return [];
  const withBase = Object.fromEntries(
    Object.entries(plan.files).map(([key, files]) => [
      key,
      files.map((file) => `${base}${file}`),
    ]),
  );
  return [
    {
      // Data only: a browser never runs a JSON script, so the page's
      // Content-Security-Policy allows it. `<` is escaped so a file name
      // can never close the tag. It comes before the script that reads it.
      tag: 'script',
      attrs: { type: 'application/json', id: PAGE_FILES_DATA_ID },
      children: JSON.stringify(withBase).replace(/</g, '\\u003c'),
      injectTo: 'head',
    },
    {
      tag: 'script',
      attrs: {
        type: 'module',
        async: true,
        fetchpriority: 'high',
        crossorigin: true,
        src: `${base}${plan.startFile}`,
      },
      injectTo: 'head',
    },
  ];
}

export function pageFilesPlugin(): Plugin {
  let root = '';
  let base = '/';
  let devBuild = false;
  return {
    name: 'rtj-page-files',
    apply: 'build',
    configResolved(config) {
      root = config.root;
      base = config.base;
      devBuild = !config.isProduction;
    },
    buildEnd() {
      const loaders = inRoot(root, PAGE_LOADERS_MODULE);
      const info = this.getModuleInfo(loaders);
      const problems = info
        ? checkLoaderImports(info.dynamicallyImportedIds, root, devBuild)
        : [`${PAGE_LOADERS_MODULE} is not in the build`];
      if (problems.length > 0) {
        this.error(`Page file check failed:\n- ${problems.join('\n- ')}`);
      }
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle }) {
        const chunks: BuiltChunk[] = Object.values(bundle ?? {}).flatMap(
          (file) =>
            file.type === 'chunk'
              ? [
                  {
                    fileName: file.fileName,
                    isEntry: file.isEntry,
                    facadeModuleId: file.facadeModuleId,
                    imports: file.imports,
                    dynamicImports: file.dynamicImports,
                    moduleIds: file.moduleIds,
                    css: [...(file.viteMetadata?.importedCss ?? [])],
                  },
                ]
              : [],
        );
        const plan = planPageFiles(chunks, root, devBuild);
        if (plan.problems.length > 0) {
          throw new Error(
            `Page file check failed:\n- ${plan.problems.join('\n- ')}`,
          );
        }
        return pageFilesTags(plan, base);
      },
    },
  };
}
