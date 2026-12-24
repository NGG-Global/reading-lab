import { useState } from 'react';
import { Link } from 'react-router';
import { useGazeImport } from '../../hooks/useGazeImport';
import type { StudyDataset } from '../../models';
import { formatCount } from '../../utils/format';
import { MEASUREMENT_SOURCE_LABELS } from '../../utils/labels';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Field } from '../ui/Field';
import { SelectInput } from '../ui/SelectInput';

/** בחירת ריצת הניתוח שההחלטות שלה קובעות מה נכלל. אותה ריצה פתוחה גם בעמוד ההכנה לניתוח. */
export function RunSelector({ dataset }: { dataset: StudyDataset }) {
  const gaze = useGazeImport();
  const [pending, setPending] = useState<string | null>(null);
  const runs = dataset.analysisRuns.filter((run) => run.archivedOn === null);
  const localCount = Object.keys(gaze.reviews).length;
  const change = (runId: string) => {
    if (runId === '') gaze.closeRun();
    else gaze.openRun(runId);
  };
  return (
    <>
      <Field
        label="ריצת ניתוח"
        className="w-full sm:w-80"
        hint={
          gaze.hasRunChanges ? (
            <>
              בריצה הפתוחה יש שינויים שלא נשמרו. אפשר לשמור או לבטל אותם{' '}
              <Link to="/analysis" className="text-accent-ink underline underline-offset-2">
                בעמוד ההכנה לניתוח
              </Link>{' '}
              ואז להחליף ריצה.
            </>
          ) : (
            `מקור המדידה: ${MEASUREMENT_SOURCE_LABELS[gaze.measurementSource]}`
          )
        }
      >
        {(control) => (
          <SelectInput
            {...control}
            value={gaze.activeRun?.id ?? ''}
            disabled={gaze.hasRunChanges}
            options={[
              { value: '', label: 'עבודה מקומית, בלי ריצה שמורה' },
              ...runs.map((run) => ({ value: run.id, label: `${run.code} · ${MEASUREMENT_SOURCE_LABELS[run.measurementSource]}` })),
            ]}
            onChange={(runId) => {
              if (runId === (gaze.activeRun?.id ?? '')) return;
              if (gaze.activeRun === null && localCount > 0) setPending(runId);
              else change(runId);
            }}
          />
        )}
      </Field>
      {pending === null ? null : (
        <ConfirmDialog
          title="פתיחת ריצה שמורה"
          confirmLabel="פתיחה"
          onCancel={() => {
            setPending(null);
          }}
          onConfirm={() => {
            change(pending);
            setPending(null);
          }}
        >
          <p>
            {formatCount(localCount, 'יש החלטה מקומית אחת על מקטע', 'יש החלטות מקומיות על מקטעים')} שאינן שמורות. בפתיחת
            הריצה הן יימחקו, וההחלטות השמורות בריצה יוצגו במקומן.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}
