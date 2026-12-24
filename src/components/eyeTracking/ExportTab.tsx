import { FileCheck } from 'lucide-react';
import { useCapabilities, useWorkspace } from '../../hooks/useWorkspace';
import { useGazeImport } from '../../hooks/useGazeImport';
import { Card } from '../ui/Card';
import { ObservationExportForm, type ObservationExportFormProps } from './ObservationExportForm';

/** ייצוא התצפיות: אותן הרשאות, אותה חסימה ואותו רישום בשרת כמו בייצוא הניתוח המבוקר. */
export function ExportTab(props: Omit<ObservationExportFormProps, 'run'>) {
  const { canExportAnalysis } = useCapabilities();
  const workspace = useWorkspace();
  const { activeRun, hasRunChanges } = useGazeImport();
  return (
    <Card
      title="ייצוא נתונים"
      headingId="observation-export-heading"
      icon={<FileCheck size={18} aria-hidden="true" />}
      description="קובצי CSV ברמת התצפית ל-JASP, ל-R או ל-Python, עם מילון נתונים. המערכת אינה מריצה מבחן סטטיסטי."
    >
      {!canExportAnalysis ? (
        <p className="text-sm leading-relaxed text-ink-2">
          {workspace.kind === 'database'
            ? 'ייצוא ממסד הנתונים מותר למנהלי מחקר בלבד, וגם אז רק לאחר שמתג הייצוא של המחקר הופעל ידנית במסד הנתונים (כבוי כברירת מחדל). השרת אוכף זאת ומתעד כל ייצוא.'
            : 'ייצוא אינו זמין בתפקיד זה.'}
        </p>
      ) : activeRun === null ? (
        <p className="text-sm text-ink-2">הייצוא נרשם על ריצת ניתוח שמורה. יש לבחור ריצה למעלה.</p>
      ) : hasRunChanges ? (
        <p className="text-sm text-ink-2">יש בריצה שינויים שטרם נשמרו. יש לשמור או לבטל אותם בעמוד ההכנה לניתוח לפני הייצוא.</p>
      ) : (
        <ObservationExportForm key={activeRun.id} {...props} run={activeRun} />
      )}
    </Card>
  );
}
