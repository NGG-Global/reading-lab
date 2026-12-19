import { CircleCheck, Undo2 } from 'lucide-react';
import { Link } from 'react-router';
import type { ImportMode } from '../../models';
import { formatCount, formatNumber } from '../../utils/format';
import { Button } from '../ui/Button';

interface ImportDoneProps {
  importedCount: number;
  /** נבדקים קיימים שהושלם להם מידע. */
  completedCount?: number;
  mode?: ImportMode;
  /** הרשומות נשמרו במסד הנתונים המשותף. */
  isShared?: boolean;
  /** הייבוא הוא עדיין השינוי האחרון, ולכן ניתן לבטל אותו. */
  canUndo: boolean;
  isBusy: boolean;
  onUndo: () => void;
  onRestart: () => void;
}

/** סיום האשף: אישור שהייבוא בוצע, ואפשרות לבטל אותו. */
export function ImportDone({
  importedCount,
  completedCount = 0,
  mode = 'create',
  isShared = false,
  canUndo,
  isBusy,
  onUndo,
  onRestart,
}: ImportDoneProps) {
  return (
    <div className="space-y-4">
      <div
        role="status"
        className="flex items-start gap-2.5 rounded-lg border border-teal-200 bg-accent-soft px-4 py-3 text-sm text-teal-900"
      >
        <CircleCheck size={18} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
        <p>
          <strong className="font-semibold">הייבוא הושלם.</strong>{' '}
          {mode === 'complete'
            ? null
            : `${formatCount(importedCount, 'נוסף נבדק אחד', 'נבדקים נוספו')}. `}
          {mode === 'create'
            ? null
            : `${
                completedCount === 1
                  ? 'הושלם מידע לנבדק קיים אחד'
                  : `הושלם מידע ל-${formatNumber(completedCount)} נבדקים קיימים`
              }. `}
          {isShared
            ? 'מסד הנתונים אישר את השמירה, והרשומות זמינות לכל צוות המחקר.'
            : 'הנתונים מוחזקים בזיכרון הדפדפן בלבד; כדי לשמור אותם יש להוריד גיבוי מלא.'}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Link
          to="/participants"
          className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-sm font-medium text-white shadow-xs hover:bg-accent-hover"
        >
          מעבר לעמוד הנבדקים
        </Link>
        <Button onClick={onRestart}>ייבוא קובץ נוסף</Button>
        {canUndo ? (
          <Button
            variant="ghost"
            disabled={isBusy}
            icon={<Undo2 size={16} aria-hidden="true" />}
            onClick={onUndo}
          >
            ביטול הייבוא
          </Button>
        ) : null}
      </div>
    </div>
  );
}
