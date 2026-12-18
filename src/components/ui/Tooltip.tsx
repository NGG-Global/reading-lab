import { useCallback, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface TooltipProps {
  /** תוכן ההסבר. נקרא גם על ידי קוראי מסך. */
  content: ReactNode;
  children: ReactNode;
}

/** מחצית הרוחב המרבי של ההסבר (`max-w-64`), בתוספת שוליים. */
const HALF_MAX_WIDTH = 136;

interface Position {
  top: number;
  left: number;
}

/**
 * הסבר קצר לרכיב. נפתח בריחוף, במיקוד מקלדת ובהקשה, כך שאינו תלוי בעכבר.
 * המידע החיוני מופיע תמיד גם בטקסט הרכיב עצמו.
 */
export function Tooltip({ content, children }: TooltipProps) {
  const id = useId();
  const triggerRef = useRef<HTMLSpanElement>(null);
  const [position, setPosition] = useState<Position | null>(null);

  const open = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    // ההסבר ממורכז מתחת לרכיב, ונשאר בתוך גבולות המסך גם בקצוות.
    const center = rect.left + rect.width / 2;
    const margin = Math.min(HALF_MAX_WIDTH, window.innerWidth / 2);
    setPosition({
      top: rect.bottom + 6,
      left: Math.min(Math.max(center, margin), window.innerWidth - margin),
    });
  }, []);

  const close = useCallback(() => {
    setPosition(null);
  }, []);

  return (
    <>
      <span
        ref={triggerRef}
        tabIndex={0}
        aria-describedby={id}
        onMouseEnter={open}
        onMouseLeave={close}
        onFocus={open}
        onBlur={close}
        onClick={open}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && position) {
            event.stopPropagation();
            close();
          }
        }}
        className="inline-flex rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {children}
      </span>
      <span id={id} role="tooltip" className="sr-only">
        {content}
      </span>
      {position
        ? createPortal(
            <div
              aria-hidden="true"
              style={{ top: position.top, left: position.left }}
              className="pointer-events-none fixed z-[60] w-max max-w-64 -translate-x-1/2 rounded-md bg-navy-950 px-2.5 py-1.5 text-xs leading-relaxed text-white shadow-overlay"
            >
              {content}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
