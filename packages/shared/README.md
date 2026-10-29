# @rtj/shared

Code that BOTH apps run, so it is written once:

| File | What |
|---|---|
| `src/decimal.ts` | The ONE `Decimal` class (decimal.js) and its ONE setting: precision 50, `ROUND_HALF_UP` |
| `src/performance/performanceSeries.ts` | The dashboard performance maths (portfolio TWRR line, tag basket line, benchmark overlay). The web chart runs it in the browser; the backend runs it for the export |
| `src/benchmarks.ts` | The benchmark whitelist |
| `src/dates.ts` | UTC-day helpers (`shiftDay`, `todayUtcDay`) and the 7-day benchmark baseline buffer |
| `src/zoneTime.ts` | Wall-clock time in a time zone ↔ UTC instant (`instantFromZoneParts`, `partsInZone`), incl. the DST rule. The web uses it for form times and day filters; the backend for recurring entries and export day ranges |
| `src/exportFiles.ts` | Export file names (`r_trading_journal_<name>_<YYYYMMDD>.csv`, the ZIP name, the date stamp). The backend writes them in the download header; the web shows them and names the files inside a ZIP |

## How the apps use it

```
packages/shared/src  ──npm run build──►  dist/esm  ← web (Vite, vitest)
                                         dist/cjs  ← backend (NestJS, jest)
```

Each app has `"@rtj/shared": "file:../packages/shared"`. npm only makes a
**link** to this folder: it does not install this package's dependencies and
does not build it. So, before an app can use it:

```sh
cd packages/shared && npm ci && npm run build
```

CI and the Docker images do this first. The apps read `dist/`, not `src/`, so
a stale `dist/` would silently run old maths. To prevent that, each app runs
`scripts/ensure-built.mjs` before its `dev`, `start`, `test` and `build` npm
scripts (`pre*` hooks). It fingerprints the source (`dist/.source-hash`),
does nothing when it matches (well under a second), and rebuilds when it does
not. Two gaps remain: a dev server that is ALREADY running does not see a
change here until it is restarted, and a tool run directly (`npx jest`,
`npx tsc`) skips npm's hooks — run `npm run build` here first in that case.

Neither app may install `decimal.js` itself. A second copy would be a second
class without this setting, and when two classes mix, the number on the left
of an operation silently decides the precision. ESLint blocks a direct
`decimal.js` import in both apps.

## Checks

```sh
npm run lint && npm run format:check && npm run typecheck && npm test && npm run build
```

The unit tests live here and run in `.github/workflows/shared-ci.yml`.

## Adding a dependency

Each app's `package-lock.json` keeps a copy of this package's dependency list
(under `"../packages/shared"`), and `npm ci` does not check it. After changing
the dependencies here, run `npm install` in each app too, so its lock file
matches; otherwise the next unrelated `npm install` there changes it by
surprise.

npm 10 (bundled with Node 22) crashes with `Cannot read properties of null
(reading 'edgesOut')` when it resolves this package's dev tools from scratch.
If `npm install <pkg>` hits that, write the lock file with npm 11 instead:
`npx -y npm@11 install <pkg>`. Installing from the lock file (`npm ci`) works
on npm 10.
