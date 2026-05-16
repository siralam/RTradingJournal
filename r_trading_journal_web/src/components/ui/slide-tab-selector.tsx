import { useLayoutEffect, useRef, useState } from 'react';
import { cn } from './utils';

interface SlideTabOption<T extends string> {
  value: T;
  label: string;
  activeColor?: string;
}

interface SlideTabSelectorProps<T extends string> {
  options: SlideTabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}

function SlideTabSelector<T extends string>({
  options,
  value,
  onChange,
  className,
}: SlideTabSelectorProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [sliderStyle, setSliderStyle] = useState<{
    left: number;
    width: number;
  }>({ left: 0, width: 0 });
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    const activeIndex = options.findIndex((o) => o.value === value);
    const btn = buttonRefs.current[activeIndex];
    if (btn) {
      setSliderStyle({ left: btn.offsetLeft, width: btn.offsetWidth });
      setReady(true);
    }
  }, [value, options]);

  return (
    <div
      ref={containerRef}
      className={cn(
        'relative grid p-1 bg-muted/60 rounded-[10px] border border-border',
        className,
      )}
      style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}
      role="tablist"
    >
      {/* Sliding pill */}
      <div
        aria-hidden
        className={cn(
          'absolute top-1 bottom-1 rounded-[7px] bg-background shadow-sm',
          ready ? 'transition-all duration-200 ease-in-out' : 'transition-none',
        )}
        style={{ left: sliderStyle.left, width: sliderStyle.width }}
      />

      {options.map((opt, i) => (
        <button
          key={opt.value}
          ref={(el) => {
            buttonRefs.current[i] = el;
          }}
          type="button"
          role="tab"
          aria-selected={value === opt.value}
          onClick={() => onChange(opt.value)}
          className={cn(
            'relative z-10 flex items-center justify-center h-9 rounded-[7px]',
            'text-[12.5px] font-semibold transition-colors duration-150',
            value === opt.value
              ? (opt.activeColor ?? 'text-foreground')
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

export { SlideTabSelector };
export type { SlideTabOption, SlideTabSelectorProps };
