import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { CoverageCell, CoverageRow, Story } from '../../models';
import { COVERAGE_TONES } from '../../services/coverage';
import { cellAt, completionOf, type CoverageGroup } from '../../services/coverageQuery';
import { ROW_HEIGHT_PX, rowWindow } from '../../services/virtualRows';
import { cn } from '../../utils/cn';
import { COVERAGE_STATUS_LABELS, coverageLanguageLabel, ROW_ISSUE_LABELS, storyLabel } from '../../utils/coverageLabels';
import { formatCount, formatNumber, formatPercent } from '../../utils/format';
import { LtrText } from '../ui/LtrText';
import { MissingValue } from '../ui/MissingValue';
import { STATUS_ICONS, TONE_CLASSES } from './coverageStyle';

const FALLBACK_HEIGHT = 480;
/** שורת הכותרת הדביקה, בפיקסלים. */
const HEAD_HEIGHT_PX = 44;
const FIXED_COLUMNS = 6;

type GridItem = { kind: 'group'; group: CoverageGroup; title: string } | { kind: 'row'; group: CoverageGroup; row: CoverageRow };

interface Position {
  item: number;
  ordinal: number;
}

interface MatrixGridProps {
  groups: readonly CoverageGroup[];
  titleOf: (group: CoverageGroup) => string;
  stories: readonly Story[];
  isCompact: boolean;
  onOpen: (cell: CoverageCell) => void;
}

const HEAD_CELL = 'border-b border-line-strong bg-surface-sunken px-2 text-xs font-medium whitespace-nowrap text-ink-2';
const BODY_CELL = 'border-b border-line px-2 text-[0.8125rem] whitespace-nowrap';
/** בטלפון מוצגים רק הקוד, השפה והשיעור, כדי שהכפולות ייראו; השאר נמצא בחלונית. */
const SECONDARY = 'text-start max-md:hidden';
const STICKY_CODE = 'sticky start-0 z-10 w-18 min-w-18';
const STICKY_LANGUAGE = 'sticky start-18 z-10 w-16 min-w-16 border-e border-e-line-strong';

function cellLabel(row: CoverageRow, cell: CoverageCell): string {
  const findings = cell.findings.length === 0 ? '' : `, ${formatCount(cell.findings.length, 'ממצא אחד', 'ממצאים')}`;
  return `${row.child.code}, ${coverageLanguageLabel(row.language)}, כפולה ${formatNumber(cell.ordinal)}: ${COVERAGE_STATUS_LABELS[cell.status]}${findings}`;
}

function CellMark({ cell, isCompact }: { cell: CoverageCell; isCompact: boolean }) {
  const Icon = STATUS_ICONS[cell.status];
  return (
    <span
      className={cn(
        'relative flex h-8 items-center justify-center gap-1.5 rounded-md border transition-colors group-hover:border-accent',
        isCompact ? 'w-9' : 'w-36 justify-start px-2',
        TONE_CLASSES[COVERAGE_TONES[cell.status]],
      )}
    >
      <Icon size={16} className="shrink-0" aria-hidden="true" />
      {isCompact ? null : <span className="truncate text-xs">{COVERAGE_STATUS_LABELS[cell.status]}</span>}
      {cell.findings.length > 0 ? <span className="absolute end-0.5 top-0.5 size-1.5 rounded-full bg-current" aria-hidden="true" /> : null}
    </span>
  );
}

/**
 * המטריצה: רק השורות הנראות מצוירות. תא אחד בלבד נמצא ברצף ה-Tab, והחיצים עוברים בין
 * התאים; בממשק מימין לשמאל החץ השמאלי מתקדם לכפולה הבאה.
 */
export function MatrixGrid({ groups, titleOf, stories, isCompact, onOpen }: MatrixGridProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(FALLBACK_HEIGHT);
  const [scrollTop, setScrollTop] = useState(0);
  const [position, setPosition] = useState<Position | null>(null);
  const shouldFocus = useRef(false);
  const items = useMemo<GridItem[]>(
    () =>
      groups.flatMap((group) => [
        { kind: 'group' as const, group, title: titleOf(group) },
        ...group.rows.map((row) => ({ kind: 'row' as const, group, row })),
      ]),
    [groups, titleOf],
  );
  const [lastItems, setLastItems] = useState(items);
  if (lastItems !== items) {
    setLastItems(items);
    setPosition(null);
  }
  // מספור מחקרי אינו חייב להיות רציף, ולכן העמודות הן המספרים שקיימים בפועל.
  const numbers = useMemo(() => [...new Set(groups.flatMap((group) => group.columns.map((column) => column.ordinal)))].sort((a, b) => a - b), [groups]);
  const spreadCount = numbers.length;
  const columnCount = FIXED_COLUMNS + spreadCount;

  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    const measure = () => {
      if (element.clientHeight > 0) setHeight(element.clientHeight);
      // סינון שקיצר את הרשימה מזיז את הגלילה בלי אירוע גלילה בכל הדפדפנים.
      setScrollTop(element.scrollTop);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [items]);

  // המיקוד עובר אחרי שהשורה צוירה: שורה מחוץ לחלון מצוירת רק לאחר הגלילה אליה.
  useEffect(() => {
    if (!shouldFocus.current || position === null) return;
    const target = scroller.current?.querySelector<HTMLElement>(`[data-cell="${String(position.item)}-${String(position.ordinal)}"]`);
    if (target === null || target === undefined) return;
    shouldFocus.current = false;
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [position, scrollTop]);

  const visible = rowWindow(items.length, scrollTop, height);
  const topItem = items[Math.min(items.length - 1, Math.max(0, Math.floor(scrollTop / ROW_HEIGHT_PX)))];
  const headGroup = topItem?.group ?? null;
  const hasCells = (entry: GridItem) => entry.kind === 'row' && entry.row.cells.length > 0;
  const isVisible = position !== null && position.item >= visible.start && position.item < visible.end;
  // כשהתא הפעיל נגלל אל מחוץ לחלון, תא נראה אחר מקבל את מקומו ברצף ה-Tab.
  const visibleFirst = items.slice(visible.start, visible.end).findIndex(hasCells);
  const firstWithCells = visibleFirst === -1 ? items.findIndex(hasCells) : visible.start + visibleFirst;
  const firstItem = items[firstWithCells];
  const tabStop = isVisible ? position : { item: firstWithCells, ordinal: firstItem?.kind === 'row' ? (firstItem.row.cells[0]?.ordinal ?? 0) : 0 };

  const move = (item: number, ordinal: number) => {
    shouldFocus.current = true;
    setPosition({ item, ordinal });
    const element = scroller.current;
    if (element === null) return;
    const top = item * ROW_HEIGHT_PX;
    const viewport = height - HEAD_HEIGHT_PX;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + ROW_HEIGHT_PX > element.scrollTop + viewport) element.scrollTop = top + ROW_HEIGHT_PX - viewport;
    setScrollTop(element.scrollTop);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>, item: number, row: CoverageRow, ordinal: number) => {
    const index = row.cells.findIndex((cell) => cell.ordinal === ordinal);
    const moveTo = (cell: CoverageCell | undefined) => {
      if (cell !== undefined) move(item, cell.ordinal);
    };
    const vertical = (direction: 1 | -1, steps: number) => {
      let target: number | null = null;
      let remaining = steps;
      for (let index = item + direction; index >= 0 && index < items.length && remaining > 0; index += direction) {
        const entry = items[index];
        if (entry?.kind !== 'row' || entry.row.cells.length === 0) continue;
        target = index;
        remaining -= 1;
      }
      const entry = target === null ? undefined : items[target];
      if (target === null || entry?.kind !== 'row') return;
      // אותה כפולה, ואם אינה קיימת במהדורה – הקרובה לפניה.
      const cell = entry.row.cells.findLast((candidate) => candidate.ordinal <= ordinal) ?? entry.row.cells[0];
      if (cell !== undefined) move(target, cell.ordinal);
    };
    const page = Math.max(1, Math.floor((height - HEAD_HEIGHT_PX) / ROW_HEIGHT_PX) - 1);
    const actions: Record<string, () => void> = {
      ArrowLeft: () => {
        moveTo(row.cells[index + 1]);
      },
      ArrowRight: () => {
        if (index > 0) moveTo(row.cells[index - 1]);
      },
      ArrowDown: () => {
        vertical(1, 1);
      },
      ArrowUp: () => {
        vertical(-1, 1);
      },
      PageDown: () => {
        vertical(1, page);
      },
      PageUp: () => {
        vertical(-1, page);
      },
      Home: () => {
        if (event.ctrlKey) vertical(-1, items.length);
        else moveTo(row.cells[0]);
      },
      End: () => {
        if (event.ctrlKey) vertical(1, items.length);
        else moveTo(row.cells.at(-1));
      },
    };
    const action = actions[event.key];
    if (action === undefined) return;
    event.preventDefault();
    action();
  };

  const spacer = (key: string, size: number) =>
    size === 0 ? null : (
      <tr key={key} aria-hidden="true">
        <td colSpan={columnCount} style={{ height: size, padding: 0 }} />
      </tr>
    );

  return (
    <div
      ref={scroller}
      onScroll={(event) => {
        setScrollTop(event.currentTarget.scrollTop);
      }}
      className="scroll-thin relative max-h-[70vh] min-h-56 overflow-auto rounded-lg border border-line bg-surface"
    >
      <table role="grid" aria-label="מטריצת כיסוי הכפולות" aria-rowcount={items.length + 1} aria-colcount={columnCount} className="w-full border-separate border-spacing-0">
        <thead className="sticky top-0 z-20">
          <tr aria-rowindex={1} style={{ height: HEAD_HEIGHT_PX }}>
            <th scope="col" className={cn(HEAD_CELL, 'text-start', STICKY_CODE)}>
              נבדק/ת
            </th>
            <th scope="col" className={cn(HEAD_CELL, 'text-start', STICKY_LANGUAGE)}>
              שפה
            </th>
            <th scope="col" className={cn(HEAD_CELL, SECONDARY)}>
              ספר
            </th>
            <th scope="col" className={cn(HEAD_CELL, SECONDARY)}>
              מפגש
            </th>
            <th scope="col" className={cn(HEAD_CELL, SECONDARY)}>
              הקלטות
            </th>
            <th scope="col" className={cn(HEAD_CELL, 'text-start')}>
              הושלם
            </th>
            {numbers.map((ordinal, index) => {
              const column = headGroup?.columns.find((entry) => entry.ordinal === ordinal);
              return (
                <th key={ordinal} scope="col" aria-colindex={FIXED_COLUMNS + index + 1} className={cn(HEAD_CELL, 'text-center')}>
                  <span className="sr-only">כפולה </span>
                  <span className="tabular-nums">{formatNumber(ordinal)}</span>
                  {column?.pageLabel == null ? null : <LtrText className="block text-[0.6875rem] font-normal text-ink-3">{column.pageLabel}</LtrText>}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {spacer('before', visible.paddingTop)}
          {items.slice(visible.start, visible.end).map((entry, offset) => {
            const item = visible.start + offset;
            if (entry.kind === 'group') {
              return (
                <tr key={`group-${entry.group.key}`} aria-rowindex={item + 2} style={{ height: ROW_HEIGHT_PX }}>
                  <th scope="rowgroup" colSpan={columnCount} className="border-b border-line bg-surface-sunken p-0 text-start">
                    <span className="sticky start-0 inline-flex items-baseline gap-2 px-3 text-sm font-semibold text-ink">
                      {entry.title}
                      <span className="text-xs font-normal text-ink-2">{formatCount(entry.group.rows.length, 'קריאה אחת', 'קריאות')}</span>
                    </span>
                  </th>
                </tr>
              );
            }
            const { row } = entry;
            const completion = completionOf(row);
            return (
              <tr key={row.key} aria-rowindex={item + 2} style={{ height: ROW_HEIGHT_PX }} className="bg-surface">
                <th scope="row" className={cn(BODY_CELL, STICKY_CODE, 'bg-surface text-start font-medium text-ink')}>
                  <LtrText mono>{row.child.code}</LtrText>
                </th>
                <td className={cn(BODY_CELL, STICKY_LANGUAGE, 'bg-surface text-ink-2')}>{coverageLanguageLabel(row.language)}</td>
                <td className={cn(BODY_CELL, SECONDARY, 'text-ink')}>{storyLabel(row.storyId, stories)}</td>
                <td className={cn(BODY_CELL, SECONDARY, 'text-ink-2 tabular-nums')}>{formatNumber(row.session.sequence)}</td>
                <td className={cn(BODY_CELL, SECONDARY, 'text-ink-2 tabular-nums')}>{formatNumber(row.availableRecordingCount)}</td>
                <td className={cn(BODY_CELL, 'text-ink tabular-nums')}>
                  {completion === null ? <MissingValue label="לא תועדו כפולות שהוצגו" /> : formatPercent(completion * 100)}
                </td>
                {row.cells.length === 0 ? (
                  <td colSpan={Math.max(1, spreadCount)} className={cn(BODY_CELL, 'text-ink-2')}>
                    {row.issues.map((issue) => ROW_ISSUE_LABELS[issue]).join(' · ') || 'אין כפולות להצגה'}
                  </td>
                ) : (
                  numbers.map((ordinal, index) => {
                    const cell = cellAt(row, ordinal);
                    if (cell === null) return <td key={ordinal} aria-colindex={FIXED_COLUMNS + index + 1} className="border-b border-line" />;
                    const isTabStop = tabStop.item === item && tabStop.ordinal === cell.ordinal;
                    return (
                      <td key={ordinal} role="gridcell" aria-colindex={FIXED_COLUMNS + index + 1} className="border-b border-line p-0 text-center">
                        <button
                          type="button"
                          data-cell={`${String(item)}-${String(cell.ordinal)}`}
                          tabIndex={isTabStop ? 0 : -1}
                          aria-label={cellLabel(row, cell)}
                          title={COVERAGE_STATUS_LABELS[cell.status]}
                          onKeyDown={(event) => {
                            handleKeyDown(event, item, row, cell.ordinal);
                          }}
                          onFocus={() => {
                            setPosition({ item, ordinal: cell.ordinal });
                          }}
                          onClick={() => {
                            onOpen(cell);
                          }}
                          className="group inline-flex h-[2.6875rem] min-w-11 items-center justify-center px-0.5"
                        >
                          <CellMark cell={cell} isCompact={isCompact} />
                        </button>
                      </td>
                    );
                  })
                )}
              </tr>
            );
          })}
          {spacer('after', visible.paddingBottom)}
        </tbody>
      </table>
    </div>
  );
}
