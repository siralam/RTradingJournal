/**
 * Guards the nginx Content-Security-Policy invariants that nothing else
 * enforces automatically (see .agent/rules: automate invariants, don't
 * rely on memory):
 *
 * 1. nginx replaces (never merges) inherited `add_header` directives in
 *    any location block that declares its own — so every location block
 *    with an `add_header` MUST re-declare the CSP (and the other
 *    security headers), or that response class silently loses them.
 * 2. Every external origin the app code actually references must be
 *    allowed by the policy, or the browser blocks it in production only
 *    (there is no report endpoint — a violation would be invisible).
 * 3. The `__CONNECT_SRC_API__` placeholder and the Docker bake step
 *    that substitutes it (scripts/docker-bake-csp.sh) must stay wired
 *    in both Dockerfiles.
 */
/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const nginxConf = readFileSync(join(repoRoot, 'nginx.conf'), 'utf8');

const SECURITY_HEADERS = [
  'X-Content-Type-Options',
  'X-Frame-Options',
  'Referrer-Policy',
  'Content-Security-Policy',
];

/** The single-source policy string from the `map $host $csp` block. */
function extractPolicy(): string {
  const m = nginxConf.match(
    /map\s+\$host\s+\$csp\s*\{[^}]*default\s+"([^"]+)"/,
  );
  if (!m)
    throw new Error('nginx.conf: map $host $csp { default "..." } not found');
  return m[1];
}

/** Location blocks; nginx.conf has no nested braces inside them. */
function extractLocationBlocks(): { header: string; body: string }[] {
  const blocks: { header: string; body: string }[] = [];
  const re = /location\s+([^{]+)\{([^}]*)\}/g;
  for (const m of nginxConf.matchAll(re)) {
    blocks.push({ header: m[1].trim(), body: m[2] });
  }
  return blocks;
}

/**
 * Origins the app only ever LINKS to, never loads a resource from.
 *
 * CSP's fetch directives govern resources the page pulls in (scripts, styles,
 * frames, XHR) and form submissions — they do not restrict a top-level
 * navigation from an `<a href>`. Adding one of these to the policy would
 * widen it for no benefit, so they are exempt from the check below rather
 * than granted an entry.
 *
 * Add an origin here ONLY when it appears exclusively as an anchor target.
 * Anything the page fetches belongs in the CSP, not in this list.
 */
const NAVIGATION_ONLY_ORIGINS = new Set([
  // Attribution link required by the CC BY 4.0 licence on the legal page.
  'https://github.com',
  // External setup console link in FutuConnectionDialog.
  'https://open.futunn.com',
]);

/**
 * Origins in string literals in app source (src/ + admin/src/, tests
 * excluded). Comments are not scanned because only quoted URLs count.
 */
function collectReferencedOrigins(): Set<string> {
  const origins = new Set<string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(p);
      } else if (
        /\.(ts|tsx)$/.test(entry.name) &&
        !/\.(test|spec)\.(ts|tsx)$/.test(entry.name)
      ) {
        const text = readFileSync(p, 'utf8');
        for (const m of text.matchAll(/['"`](https:\/\/[^/'"`]+)/g)) {
          origins.add(m[1]);
        }
      }
    }
  };
  walk(join(repoRoot, 'src'));
  walk(join(repoRoot, 'admin', 'src'));
  return origins;
}

describe('nginx.conf CSP invariants', () => {
  it('defines the policy once via map $host $csp', () => {
    const policy = extractPolicy();
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain('__CONNECT_SRC_API__');
  });

  it('re-declares ALL security headers in every location block that declares any add_header', () => {
    const blocks = extractLocationBlocks();
    expect(blocks.length).toBeGreaterThanOrEqual(3);
    for (const { header, body } of blocks) {
      if (!body.includes('add_header')) continue; // inherits server level
      for (const h of SECURITY_HEADERS) {
        expect(body, `location ${header} must re-declare ${h}`).toContain(
          `add_header ${h}`,
        );
      }
      expect(
        body,
        `location ${header} CSP must use $csp with always`,
      ).toContain('add_header Content-Security-Policy $csp always;');
    }
  });

  it('declares the security headers at server level (for locations with no own add_header)', () => {
    const serverOnly = nginxConf.replace(/location\s+[^{]+\{[^}]*\}/g, '');
    for (const h of SECURITY_HEADERS) {
      expect(serverOnly).toContain(`add_header ${h}`);
    }
  });

  it('allows every external https origin referenced by app code', () => {
    const policy = extractPolicy();
    for (const origin of collectReferencedOrigins()) {
      if (NAVIGATION_ONLY_ORIGINS.has(origin)) continue;
      expect(
        policy,
        `origin ${origin} is referenced in src but missing from the CSP`,
      ).toContain(origin);
    }
  });

  it('keeps the Docker bake step wired in both Dockerfiles', () => {
    for (const f of ['Dockerfile', 'Dockerfile.admin']) {
      const df = readFileSync(join(repoRoot, f), 'utf8');
      expect(df, `${f} must copy the shared bake script`).toContain(
        'scripts/docker-bake-csp.sh',
      );
      expect(
        df,
        `${f} must declare the VITE_API_BASE build arg in the runtime stage`,
      ).toMatch(/FROM nginx[\s\S]*ARG VITE_API_BASE[\s\S]*docker-bake-csp\.sh/);
    }
  });
});
