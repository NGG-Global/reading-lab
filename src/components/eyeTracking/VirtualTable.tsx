import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { pageCount, ROW_HEIGHT_PX, ROWS_PER_PAGE, rowWindow } from '../../services/virtualRows';
import { formatNumber } from '../../utils/format';
import { Button } from '../ui/Button';

const FALLBACK_HEIGHT = 480;

interface VirtualTableProps {
  /** שם נגיש של הטבלה. */
  label: string;
  rowCount: number;
  columnCount: number;
  /** תאי שורת הכותרת. */
  head: ReactNode;
  /** התאים של שורה אחת, לפי מקומה ברשימה כולה. */
  renderRow: (index: number) => ReactNode;
  rowKey: (index: number) => string;
  isSelected?: (index: number) => boolean;
  /** משתנה כשהרשימה מתחלפת (סינון, מיון), ואז הטבלה חוזרת לתחילתה. */
  resetKey: unknown;
}

/** טבלה ארוכה: רק השורות הנראות מצוירות, ומעל 10,000 שורות יש גם עמודים. */
export function VirtualTable(props: VirtualTableProps) {
  const { label, rowCount, columnCount, head, renderRow, rowKey, isSelected, resetKey } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(FALLBACK_HEIGHT);
  const [scrollTop, setScrollTop] = useState(0);
  const [page, setPage] = useState(0);
  const [lastReset, setLastReset] = useState(resetKey);
  if (lastReset !== resetKey) {
    setLastReset(resetKey);
    setPage(0);
    setScrollTop(0);
  }

  useLayoutEffect(() => {
    if (scroller.current !== null) scroller.current.scrollTop = 0;
  }, [resetKey, page]);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    const measure = () => {
      if (element.clientHeight > 0) setHeight(element.clientHeight);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  const pages = pageCount(rowCount);
  const first = page * ROWS_PER_PAGE;
  const inPage = Math.min(ROWS_PER_PAGE, Math.max(0, rowCount - first));
  const visible = rowWindow(inPage, scrollTop, height);
  const spacer = (key: string, size: number) =>
    size === 0 ? null : (
      <tr key={key} aria-hidden="true">
        <td colSpan={columnCount} style={{ height: size, padding: 0 }} />
      </tr>
    );
  const goTo = (next: number) => {
    setPage(next);
    setScrollTop(0);
  };

  return (
    <div>
      <div
        ref={scroller}
        role="region"
        aria-label={label}
        tabIndex={0}
        onScroll={(event) => {
          setScrollTop(event.currentTarget.scrollTop);
        }}
        className="scroll-thin relative max-h-[30rem] overflow-auto rounded-md border border-line"
      >
        <table aria-rowcount={rowCount + 1} className="w-full border-separate border-spacing-0 text-[0.8125rem]">
          <thead className="sticky top-0 z-20 bg-surface-sunken text-ink-2">
            <tr aria-rowindex={1}>{head}</tr>
          </thead>
          <tbody>
            {spacer('before', visible.paddingTop)}
            {Array.from({ length: visible.end - visible.start }, (_, offset) => {
              const index = first + visible.start + offset;
              const selected = isSelected?.(index) === true;
              return (
                <tr
                  key={rowKey(index)}
                  aria-rowindex={index + 2}
                  {...(selected ? { 'aria-current': 'true' as const } : {})}
                  style={{ height: ROW_HEIGHT_PX }}
                  className={selected ? 'bg-accent-soft' : 'bg-surface hover:bg-surface-hover'}
                >
                  {renderRow(index)}
                </tr>
              );
            })}
            {spacer('after', visible.paddingBottom)}
          </tbody>
        </table>
      </div>
      {pages > 1 ? (
        <nav aria-label={`עמודי ${label}`} className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink-2">
          <Button size="sm" disabled={page === 0} onClick={() => { goTo(page - 1); }}>
            הקודם
          </Button>
          <span className="tabular-nums">
            שורות {formatNumber(first + 1)} עד {formatNumber(first + inPage)} (עמוד {formatNumber(page + 1)} מתוך {formatNumber(pages)})
          </span>
          <Button size="sm" disabled={page >= pages - 1} onClick={() => { goTo(page + 1); }}>
            הבא
          </Button>
        </nav>
      ) : null}
    </div>
  );
}
