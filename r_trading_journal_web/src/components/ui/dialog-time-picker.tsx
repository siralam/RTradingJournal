import * as React from 'react';
import { TimePicker, type TimePickerProps } from './time-picker';

/**
 * TimePicker that automatically portals its popover into the surrounding
 * dialog. Radix Dialog wraps its content in react-remove-scroll, which
 * globally locks wheel/touch scrolling; a popover portalled to <body> falls
 * outside the dialog subtree and inherits that lock, so the hour/minute
 * columns can't be scrolled. Portalling into the dialog content element
 * escapes the lock.
 *
 * Use this instead of the raw <TimePicker> anywhere inside a Dialog so the
 * fix can never be forgotten again.
 */
function DialogTimePicker(props: Omit<TimePickerProps, 'portalContainer'>) {
  const anchorRef = React.useRef<HTMLDivElement>(null);
  const [container, setContainer] = React.useState<HTMLElement | null>(null);

  React.useLayoutEffect(() => {
    const el = anchorRef.current?.closest<HTMLElement>(
      '[data-slot="dialog-content"]',
    );
    setContainer(el ?? null);
  }, []);

  return (
    <div ref={anchorRef}>
      <TimePicker {...props} portalContainer={container} />
    </div>
  );
}

export { DialogTimePicker };
