import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

/**
 * The width of the pretend screen the preview is drawn on, for each real
 * screen size. The app's layout switches with the REAL screen width (its
 * CSS breakpoints: Tailwind `sm` 640px, `md` 768px, `lg` 1024px, plus a few
 * `max-width: 640px` rules), so a phone gets the phone layout and a desktop
 * the desktop layout. The pretend width only has to be a typical width
 * inside the same range, so the layout fits it.
 */
export interface PreviewWidths {
  /** Under 640px. */
  phone: number;
  /** 640px to 767px (a phone on its side, a narrow window). */
  small: number;
  /** 768px to 1023px. */
  tablet: number;
  /** 1024px and up. */
  desktop: number;
}

const DEFAULT_WIDTHS: PreviewWidths = {
  phone: 390,
  small: 720,
  tablet: 960,
  desktop: 1280,
};

type ScreenSize = keyof PreviewWidths;

// Largest first: the first one that matches wins.
const SCREEN_QUERIES: ReadonlyArray<[ScreenSize, string]> = [
  ['desktop', '(min-width: 1024px)'],
  ['tablet', '(min-width: 768px)'],
  ['small', '(min-width: 640px)'],
];

function readScreenSize(): ScreenSize {
  const match = SCREEN_QUERIES.find(([, q]) => window.matchMedia(q).matches);
  return match ? match[0] : 'phone';
}

function subscribeToScreenSize(onChange: () => void): () => void {
  const lists = SCREEN_QUERIES.map(([, q]) => window.matchMedia(q));
  lists.forEach((list) => list.addEventListener('change', onChange));
  return () =>
    lists.forEach((list) => list.removeEventListener('change', onChange));
}

interface PreviewFrameProps {
  children: ReactNode;
  /** What the picture shows, for screen readers (it is one image to them). */
  label: string;
  widths?: PreviewWidths;
  /** Extra class on the frame, e.g. `is-hero` for the big shadow. */
  className?: string;
}

/**
 * Shows real app UI as a picture: drawn at a normal screen width, then
 * shrunk to fit the frame's width. The frame's height follows the shrunk
 * content, so nothing is cut off and nothing scrolls.
 *
 * It is only a picture. An invisible shield on top takes every click, tap,
 * hover and scroll, and the content is `inert` (no keyboard focus) and
 * hidden from screen readers, which hear `label` instead.
 */
export function PreviewFrame({
  children,
  label,
  widths = DEFAULT_WIDTHS,
  className = '',
}: PreviewFrameProps) {
  const screenSize = useSyncExternalStore(
    subscribeToScreenSize,
    readScreenSize,
    () => 'desktop' as const,
  );
  const stageWidth = widths[screenSize];
  const frameRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ scale: number; height: number } | null>(
    null,
  );

  // Measure before paint, and again whenever the frame or the content
  // changes size (window resize, the chart finishing its first draw).
  useLayoutEffect(() => {
    const frame = frameRef.current;
    const stage = stageRef.current;
    if (!frame || !stage) return;
    const measure = () => {
      // `clientWidth` / `offsetHeight` ignore the CSS scale, so these are
      // the frame's real width and the content's full-size height.
      const scale = frame.clientWidth / stageWidth;
      const height = stage.offsetHeight * scale;
      setSize((old) =>
        old && old.scale === scale && old.height === height
          ? old
          : { scale, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [stageWidth]);

  return (
    <div
      ref={frameRef}
      className={`lp-preview ${className}`}
      role="img"
      aria-label={label}
      style={size ? { height: size.height } : undefined}
    >
      <div
        ref={stageRef}
        className="lp-preview-stage"
        style={{
          width: stageWidth,
          transform: size ? `scale(${size.scale})` : undefined,
          visibility: size ? undefined : 'hidden',
        }}
        aria-hidden="true"
        inert
      >
        {children}
      </div>
      <div className="lp-preview-shield" />
    </div>
  );
}
