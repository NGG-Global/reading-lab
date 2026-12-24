import type { OpenedExport } from '../../hooks/useOpenStoredExports';
import { formatCount } from '../../utils/format';
import { OPEN_STORED_PROBLEM_LABELS, RESEARCH_FILE_FAILURE_LABELS } from '../../utils/labels';
import { storedExportName } from '../analysis/pupilGroupName';

function textOf(entry: OpenedExport): string {
  switch (entry.status) {
    case 'added':
      return entry.missingFiles === 0
        ? 'נפתח, והגיבוב של כל קובץ נבדק.'
        : `נפתח, אבל ${formatCount(entry.missingFiles, 'קובץ אחד שלו אינו זמין', 'קבצים שלו אינם זמינים')} במאגר.`;
    case 'duplicate':
      return 'קובץ הקיבועים כבר פתוח בביקור זה.';
    case 'too_many_groups':
      return 'פתוחות יותר מדי תיקיות. הייצוא לא נפתח.';
    case 'over_budget':
      return 'לא נפתח: יחד איתו היו פתוחים יותר מדי קיבועים. אפשר להסיר ייצוא פתוח ולנסות שוב.';
    case 'cancelled':
      return 'הפתיחה בוטלה.';
    case 'failed':
      return entry.problem === null
        ? RESEARCH_FILE_FAILURE_LABELS[entry.failure ?? 'failed']
        : OPEN_STORED_PROBLEM_LABELS[entry.problem];
  }
}

/** תוצאת הפתיחה של ייצואים מהמאגר. */
export function OpenedExports({ opened, busy }: { opened: readonly OpenedExport[]; busy: boolean }) {
  return (
    <div aria-live="polite" className="space-y-1 text-sm">
      {busy ? <p className="text-ink-2">מוריד את הקבצים מהמאגר ובודק אותם…</p> : null}
      {opened.map((entry) => (
        <p
          key={entry.groupSha256}
          className={
            entry.status === 'added' && entry.missingFiles === 0
              ? 'text-success-ink'
              : entry.status === 'failed'
                ? 'text-danger-ink'
                : 'text-warning-ink'
          }
        >
          {`${storedExportName(entry.groupSha256)}: ${textOf(entry)}`}
        </p>
      ))}
    </div>
  );
}
