import { describe, expect, it } from 'vitest';
import {
  checkLoaderImports,
  PAGE_FILE_MODULES,
  pageFilesTags,
  planPageFiles,
  START_FIRST_PAGE_MODULE,
  type BuiltChunk,
} from './pageFilesPlugin';
import type { PageFileKey } from '../routes/firstScreen';

const ROOT = '/app';
const at = (module: string) => `${ROOT}/${module}`;

function chunk(fileName: string, parts: Partial<BuiltChunk> = {}): BuiltChunk {
  return {
    fileName,
    isEntry: false,
    facadeModuleId: null,
    imports: [],
    dynamicImports: [],
    moduleIds: [],
    css: [],
    ...parts,
  };
}

/** A build where every page has its own file, sharing `shared.js`. */
function goodBuild(): BuiltChunk[] {
  const keys = Object.keys(PAGE_FILE_MODULES) as PageFileKey[];
  return [
    chunk('main.js', {
      isEntry: true,
      facadeModuleId: at('index.html'),
      imports: ['rule.js'],
      dynamicImports: keys.map((k) => `${k}.js`),
      moduleIds: [at('src/main.tsx'), at('src/App.tsx')],
      css: ['main.css'],
    }),
    chunk('start.js', {
      isEntry: true,
      facadeModuleId: at(START_FIRST_PAGE_MODULE),
      imports: ['rule.js'],
    }),
    chunk('rule.js', { moduleIds: [at('src/routes/firstScreen.ts')] }),
    chunk('shared.js', { imports: ['rule.js'], css: ['main.css', 'x.css'] }),
    ...keys.map((k) =>
      chunk(`${k}.js`, {
        facadeModuleId: at(PAGE_FILE_MODULES[k]),
        moduleIds: [at(PAGE_FILE_MODULES[k])],
        imports: ['shared.js'],
      }),
    ),
  ];
}

describe('planPageFiles', () => {
  it('lists each page file with what it needs beyond the main file', () => {
    const plan = planPageFiles(goodBuild(), ROOT, false);
    expect(plan.problems).toEqual([]);
    expect(plan.startFile).toBe('start.js');
    // rule.js and main.css come with the main file, so they are left out.
    expect(plan.files.core).toEqual(['core.js', 'shared.js', 'x.css']);
    expect(plan.files.landing).toEqual(['landing.js', 'shared.js', 'x.css']);
  });

  it('fails when a page is inside the main file', () => {
    const build = goodBuild();
    build[0].moduleIds.push(at(PAGE_FILE_MODULES.support));
    expect(planPageFiles(build, ROOT, false).problems).toEqual([
      `${PAGE_FILE_MODULES.support} is in the main file; it must be its own file`,
    ]);
  });

  it('fails when a page has no file of its own', () => {
    const build = goodBuild().filter((c) => c.fileName !== 'settings.js');
    expect(planPageFiles(build, ROOT, false).problems).toEqual([
      `${PAGE_FILE_MODULES.settings} has no file of its own (is it still loaded with import()?)`,
    ]);
  });

  it('lets a production build leave out the dev-only page', () => {
    const build = goodBuild().filter(
      (c) => c.fileName !== 'developer-tools.js',
    );
    expect(planPageFiles(build, ROOT, false).problems).toEqual([]);
    expect(planPageFiles(build, ROOT, true).problems).toHaveLength(1);
  });

  it('fails when the start script can load pages', () => {
    const build = goodBuild();
    build.find((c) => c.fileName === 'rule.js')!.dynamicImports.push('core.js');
    expect(planPageFiles(build, ROOT, false).problems).toEqual([
      `${START_FIRST_PAGE_MODULE} must not import page loaders (it made the main file split apart)`,
    ]);
  });
});

describe('pageFilesTags', () => {
  const tags = pageFilesTags(
    { files: { core: ['a</script>.js'] }, startFile: 'start.js', problems: [] },
    '/',
  );

  it('adds the file list (as data), then the async start script, at the end of <head>', () => {
    // Not at the start: that would push <meta charset> past the first 1024
    // bytes, where browsers look for it.
    expect(tags.map((t) => t.injectTo)).toEqual(['head', 'head']);
    expect(tags[0].attrs).toEqual({
      type: 'application/json',
      id: 'rtj-page-files',
    });
    expect(tags[1].attrs).toMatchObject({
      type: 'module',
      async: true,
      fetchpriority: 'high',
      src: '/start.js',
    });
  });

  it('writes full addresses, and a file name can never close the data tag', () => {
    expect(tags[0].children).not.toContain('</script>');
    expect(JSON.parse(tags[0].children as string)).toEqual({
      core: ['/a</script>.js'],
    });
  });
});

describe('checkLoaderImports', () => {
  const all = Object.values(PAGE_FILE_MODULES).map(at);

  it('passes when the loaders load exactly the listed pages', () => {
    expect(checkLoaderImports(all, ROOT, true)).toEqual([]);
    expect(checkLoaderImports(all, ROOT, false)).toEqual([]);
  });

  it('lets a production build leave out the dev-only page', () => {
    const withoutDevTools = all.filter(
      (id) => id !== at(PAGE_FILE_MODULES['developer-tools']),
    );
    expect(checkLoaderImports(withoutDevTools, ROOT, false)).toEqual([]);
    expect(checkLoaderImports(withoutDevTools, ROOT, true)).toHaveLength(1);
  });

  it('fails on a page loaded but not listed, and on a listed page not loaded', () => {
    const imported = [
      ...all.filter((id) => id !== at(PAGE_FILE_MODULES.roadmap)),
      at('src/components/NewPage.tsx'),
    ];
    expect(checkLoaderImports(imported, ROOT, false)).toEqual([
      `${at('src/components/NewPage.tsx')} is loaded in src/routes/pageLoaders.ts but missing from PAGE_FILE_MODULES`,
      `${at(PAGE_FILE_MODULES.roadmap)} is in PAGE_FILE_MODULES but src/routes/pageLoaders.ts does not load it`,
    ]);
  });
});
