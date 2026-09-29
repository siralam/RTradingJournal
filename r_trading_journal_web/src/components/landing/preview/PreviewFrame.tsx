import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { usePreviewScreenSize, type PreviewWidths } from './previewScreenSize';

export type { PreviewWidths };

/**
 * The width of the pretend screen the preview is drawn on, for each real
 * screen size. The pretend width only has to be a typical width inside the
 * same range as the real one, so the app's layout for that range fits it.
 */
const DEFAULT_WIDTHS: PreviewWidths = {
  phone: 390,
  small: 720,
  tablet: 960,
  desktop: 1280,
};

/** Room (in stage pixels) left under anything that sticks out below. */
const OVERHANG_ROOM = 16;

interface PreviewFrameProps {
  children: ReactNode;
  /** What the picture shows, for screen readers (it is one image to them). */
  label: string;
  widths?: PreviewWidths;
  /** Extra class on the frame, e.g. `is-hero` for the big shadow. */
  className?: string;
  /**
   * Zoom in instead of shrinking: draw at real size (1:1) and show only the
   * part of the stage around the element this CSS selector finds, slid
   * into the middle of the frame. The frame fades out at its left and right
   * edges, to show there is more on each side.
   */
  focus?: string;
  /**
   * Lets people use a small part of the picture. The content then decides
   * what is only a picture itself: it wraps those parts in `inert` +
   * `aria-hidden`, and puts the class `lp-preview-live` on the part people
   * may click. Everything else still goes to the shield.
   */
  live?: boolean;
}

/**
 * Shows real app UI as a picture: drawn at a normal screen width, then
 * shrunk to fit the frame's width. The frame's height follows the shrunk
 * content, so nothing is cut off and nothing scrolls.
 *
 * With `focus`, it zooms in on part of the content instead (see there).
 *
 * It is only a picture. An invisible shield on top takes every click, tap,
 * hover and scroll, and the content is `inert` (no keyboard focus) and
 * hidden from screen readers, which hear `label` instead. With `live`, a
 * part the content picks can be used (see there).
 */
export function PreviewFrame({
  children,
  label,
  widths = DEFAULT_WIDTHS,
  className = '',
  focus,
  live = false,
}: PreviewFrameProps) {
  const screenSize = usePreviewScreenSize();
  const stageWidth = widths[screenSize];
  const frameRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{
    scale: number;
    height: number;
    /** How far (stage pixels) the stage is slid left to show the focus. */
    shift: number;
  } | null>(null);

  // Measure before paint, and again whenever the frame or the content
  // changes size (window resize, the chart finishing its first draw, a
  // tooltip moving into place).
  useLayoutEffect(() => {
    const frame = frameRef.current;
    const stage = stageRef.current;
    if (!frame || !stage) return;
    const measure = () => {
      // `clientWidth` / `offsetHeight` / `scrollHeight` ignore the CSS
      // scale, so these are the frame's real width and the content's
      // full-size height. `scrollHeight` also counts what sticks out below
      // the content, such as a chart tooltip hanging under the chart; that
      // gets a little room under it, so it does not touch the frame's edge.
      const scale = focus ? 1 : frame.clientWidth / stageWidth;
      const full =
        stage.scrollHeight > stage.offsetHeight
          ? stage.scrollHeight + OVERHANG_ROOM
          : stage.offsetHeight;
      const height = full * scale;
      let shift = 0;
      const target = focus ? stage.querySelector(focus) : null;
      if (target) {
        // At 1:1 the page's pixels are the stage's pixels.
        const box = target.getBoundingClientRect();
        const middle =
          box.left + box.width / 2 - stage.getBoundingClientRect().left;
        const most = Math.max(0, stageWidth - frame.clientWidth);
        shift = Math.min(Math.max(middle - frame.clientWidth / 2, 0), most);
      }
      setSize((old) =>
        old &&
        old.scale === scale &&
        old.height === height &&
        old.shift === shift
          ? old
          : { scale, height, shift },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    observer.observe(stage);
    // A tooltip is moved into place by its style, which changes no size
    // the ResizeObserver watches, so style changes inside trigger a
    // measure too.
    const styles = new MutationObserver(measure);
    styles.observe(stage, {
      subtree: true,
      attributes: true,
      attributeFilter: ['style'],
    });
    return () => {
      observer.disconnect();
      styles.disconnect();
    };
  }, [stageWidth, focus]);

  return (
    <div
      ref={frameRef}
      className={`lp-preview${focus ? ' is-zoomed' : ''}${live ? ' is-live' : ''} ${className}`}
      // A live picture holds a button, and an image cannot (a screen
      // reader would not reach it), so it is a named group instead.
      role={live ? 'group' : 'img'}
      aria-label={label}
      style={size ? { height: size.height } : undefined}
    >
      <div
        ref={stageRef}
        className="lp-preview-stage"
        style={{
          width: stageWidth,
          transform: !size
            ? undefined
            : size.shift
              ? `translateX(${-size.shift}px) scale(${size.scale})`
              : `scale(${size.scale})`,
          visibility: size ? undefined : 'hidden',
        }}
        aria-hidden={live ? undefined : true}
        inert={!live}
      >
        {children}
      </div>
      <div className="lp-preview-shield" />
    </div>
  );
}
