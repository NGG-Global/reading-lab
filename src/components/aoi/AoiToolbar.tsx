import { Hand, MousePointer2, Pentagon, Redo2, Square, Trash2, Undo2 } from 'lucide-react';
import type { ReactNode } from 'react';
import type { AoiCategory } from '../../models';
import { AOI_CATEGORIES } from '../../services/aoiGeometry';
import { cn } from '../../utils/cn';
import { AOI_CATEGORY_HINTS, AOI_CATEGORY_LABELS } from '../../utils/labels';
import { AOI_CATEGORY_STYLES } from './aoiCategoryStyle';
import type { AoiTool } from './AoiCanvas';

interface AoiToolbarProps {
  tool: AoiTool;
  onTool: (tool: AoiTool) => void;
  drawCategory: AoiCategory;
  onDrawCategory: (category: AoiCategory) => void;
  readOnly: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** מחיקת האזור הנבחר (לאחר אישור). `null` – אין אזור נבחר. */
  onDelete: (() => void) | null;
}

const TOOLS: { value: AoiTool; label: string; icon: ReactNode; editing: boolean }[] = [
  { value: 'select', label: 'בחירה, הזזה ושינוי גודל', icon: <MousePointer2 size={18} aria-hidden="true" />, editing: false },
  { value: 'pan', label: 'הזזת התצוגה', icon: <Hand size={18} aria-hidden="true" />, editing: false },
  { value: 'rectangle', label: 'שרטוט מלבן', icon: <Square size={18} aria-hidden="true" />, editing: true },
  { value: 'polygon', label: 'שרטוט מצולע', icon: <Pentagon size={18} aria-hidden="true" />, editing: true },
];

function ToolButton({
  label,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...(pressed === undefined ? {} : { 'aria-pressed': pressed })}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex size-11 items-center justify-center rounded-md border transition-colors duration-150 disabled:cursor-not-allowed disabled:text-ink-3 disabled:opacity-60',
        pressed === true
          ? 'border-accent bg-accent-soft text-accent-ink'
          : 'border-transparent text-ink-2 hover:bg-surface-hover hover:text-ink',
      )}
    >
      {children}
    </button>
  );
}

/** כלי העורך, הקטגוריה לשרטוט, ביטול וביצוע מחדש. */
export function AoiToolbar({
  tool,
  onTool,
  drawCategory,
  onDrawCategory,
  readOnly,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onDelete,
}: AoiToolbarProps) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1" role="toolbar" aria-label="כלי העורך">
        <div role="group" aria-label="כלי" className="flex items-center gap-1 rounded-md border border-line bg-surface p-0.5">
          {TOOLS.map((entry) => (
            <ToolButton
              key={entry.value}
              label={entry.label}
              pressed={tool === entry.value}
              disabled={entry.editing && readOnly}
              onClick={() => {
                onTool(entry.value);
              }}
            >
              {entry.icon}
            </ToolButton>
          ))}
        </div>
        <div role="group" aria-label="היסטוריה" className="flex items-center gap-1 rounded-md border border-line bg-surface p-0.5">
          <ToolButton label="ביטול הפעולה האחרונה (Ctrl+Z)" disabled={readOnly || !canUndo} onClick={onUndo}>
            <Undo2 size={18} aria-hidden="true" />
          </ToolButton>
          <ToolButton label="ביצוע מחדש (Ctrl+Y)" disabled={readOnly || !canRedo} onClick={onRedo}>
            <Redo2 size={18} aria-hidden="true" />
          </ToolButton>
          <ToolButton label="מחיקת האזור הנבחר" disabled={readOnly || onDelete === null} onClick={() => onDelete?.()}>
            <Trash2 size={18} aria-hidden="true" />
          </ToolButton>
        </div>
      </div>
      <fieldset disabled={readOnly} className="min-w-0">
        <legend className="mb-1 text-xs font-medium text-ink-2">קטגוריה לשרטוט</legend>
        <div className="flex flex-wrap gap-1.5">
          {AOI_CATEGORIES.map((category) => {
            const style = AOI_CATEGORY_STYLES[category];
            const selected = drawCategory === category;
            return (
              <button
                key={category}
                type="button"
                aria-pressed={selected}
                title={AOI_CATEGORY_HINTS[category]}
                onClick={() => {
                  onDrawCategory(category);
                }}
                className={cn(
                  'inline-flex min-h-10 items-center gap-2 rounded-md border px-2.5 text-[0.8125rem] transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60',
                  selected ? 'border-accent bg-accent-soft font-medium text-ink' : 'border-line bg-surface text-ink-2 hover:bg-surface-hover',
                )}
              >
                <svg width="22" height="12" aria-hidden="true" className="shrink-0">
                  <rect
                    x="1"
                    y="1"
                    width="20"
                    height="10"
                    fill={style.color}
                    fillOpacity={0.25}
                    stroke={style.color}
                    strokeWidth="2"
                    strokeDasharray={style.dash === '' ? undefined : '3 2'}
                  />
                </svg>
                {AOI_CATEGORY_LABELS[category]}
              </button>
            );
          })}
        </div>
      </fieldset>
    </div>
  );
}
