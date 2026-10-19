import { useLayoutEffect, useRef, type ReactNode } from 'react';

interface FitTextProps {
  /** Font size used when the content fits, in px. */
  maxFontSize?: number;
  /** Class for the measured text element (e.g. `ds-stat-value`). */
  className?: string;
  children: ReactNode;
}

/**
 * Single-line text that shrinks its font-size below `maxFontSize` so the
 * content always fits the parent's width — e.g. a JPY-scale NAV in a stat
 * card. Width scales linearly with font-size (any inner element sized in
 * `em`, like `.ds-stat-ccy`, preserves that), so one measurement at the max
 * size gives the exact fitted size; no minimum is enforced because hiding
 * digits is never acceptable.
 *
 * The font-size is written straight to the DOM (no state) to avoid a
 * render→measure→render loop; a ResizeObserver re-fits on container resize.
 */
export function FitText({
  maxFontSize = 23,
  className,
  children,
}: FitTextProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const fitRef = useRef<() => void>(() => {});

  const fit = () => {
    const container = containerRef.current;
    const text = textRef.current;
    if (!container || !text) return;
    text.style.fontSize = `${maxFontSize}px`;
    const natural = text.scrollWidth;
    const available = container.clientWidth;
    if (natural > available && natural > 0 && available > 0) {
      text.style.fontSize = `${(maxFontSize * available) / natural}px`;
    }
  };

  // Re-fit after every committed render: `children` is a ReactNode with no
  // stable identity to diff against, and the measurement is cheap.
  useLayoutEffect(() => {
    fitRef.current = fit;
    fit();
  });

  // One long-lived observer for container resizes (reads the latest `fit`
  // through the ref instead of being torn down and rebuilt per render).
  useLayoutEffect(() => {
    const container = containerRef.current;
    // No ResizeObserver (SSR / non-polyfilled DOM) → initial fit only.
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => fitRef.current());
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={containerRef} className="min-w-0">
      {/* inline-block: inline elements report scrollWidth as 0 */}
      <span
        ref={textRef}
        className={className}
        style={{ display: 'inline-block' }}
      >
        {children}
      </span>
    </div>
  );
}
