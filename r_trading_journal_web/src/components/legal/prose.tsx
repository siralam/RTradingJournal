import type { ReactNode } from 'react';

/**
 * Shared typography for the two policy documents. These exist so the privacy
 * and terms sections cannot drift apart visually — they are one page and must
 * read as one document.
 */

export function Heading({ children }: { children: ReactNode }) {
  return (
    <h3 className="mt-8 mb-2 text-lg font-semibold text-fg">{children}</h3>
  );
}

export function SubHeading({ children }: { children: ReactNode }) {
  return (
    <h4 className="mt-5 mb-1 text-sm font-semibold text-fg">{children}</h4>
  );
}

export function P({ children }: { children: ReactNode }) {
  return <p className="mt-3 leading-relaxed text-fg-subtle">{children}</p>;
}

export function Bullets({ children }: { children: ReactNode }) {
  return (
    <ul className="mt-3 list-disc space-y-2 pl-5 leading-relaxed text-fg-subtle">
      {children}
    </ul>
  );
}

/**
 * A passage the reader must not skim past. Used for the two statements with
 * real consequences: that uploaded statements leave the service when AI import
 * is used, and that nothing here is financial advice.
 */
export function Callout({ children }: { children: ReactNode }) {
  return (
    <div className="mt-4 rounded-lg border border-warning/40 bg-warning-soft p-4 leading-relaxed text-fg">
      {children}
    </div>
  );
}
