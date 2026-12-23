import { BookPlus, ImageDown } from 'lucide-react';
import { useState } from 'react';
import { useReferenceImageStore } from '../../hooks/useReferenceImageStore';
import { useCapabilities, useWorkspace } from '../../hooks/useWorkspace';
import type { StudyDataset } from '../../models';
import { buildDemoReferenceImageFiles } from '../../services/demoStimuli';
import { formatNumber } from '../../utils/format';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { EditionCard } from './EditionCard';
import { NewEditionDialog } from './NewEditionDialog';

/**
 * ספריית הגירויים: המהדורות של ספרי הניסוי ותמונות הייחוס שלהן. במחקר נשמרים
 * מטא-נתונים וגיבובי תוכן; התמונות עצמן נשמרות במאגר הפרטי של המחקר כשהשמירה מופעלת,
 * ואחרת נבחרות מהמכשיר בכל ביקור.
 */
export function StimulusLibrary({ dataset }: { dataset: StudyDataset }) {
  const workspace = useWorkspace();
  const { canEdit } = useCapabilities();
  const store = useReferenceImageStore();
  const [creating, setCreating] = useState(false);
  const active = dataset.stimulusEditions.filter((edition) => edition.archivedOn === null);
  const archived = dataset.stimulusEditions.filter((edition) => edition.archivedOn !== null);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        {canEdit ? (
          <Button
            variant="primary"
            icon={<BookPlus size={16} aria-hidden="true" />}
            onClick={() => {
              setCreating(true);
            }}
          >
            מהדורה חדשה
          </Button>
        ) : null}
        {workspace.kind === 'demo' && dataset.stimulusEditions.length > 0 ? (
          <Button
            icon={<ImageDown size={16} aria-hidden="true" />}
            onClick={() => {
              store.register(buildDemoReferenceImageFiles(dataset.stimulusEditions, dataset.referenceImages));
            }}
          >
            טעינת תמונות ההדגמה הסינתטיות
          </Button>
        ) : null}
        <p role="status" className="text-sm text-ink-2">
          {store.size === 0
            ? 'לא נטענו תמונות בביקור זה.'
            : store.size === 1
              ? 'תמונה אחת טעונה בזיכרון הדפדפן.'
              : `${formatNumber(store.size)} תמונות טעונות בזיכרון הדפדפן.`}
        </p>
      </div>

      {active.length === 0 ? (
        <EmptyState
          title="אין עדיין מהדורות בספרייה"
          description={
            canEdit
              ? 'מוסיפים מהדורה לכל ספר ושפת הדפסה, עם סט תמונות הייחוס שלה מהמכשיר.'
              : 'מהדורות יתווספו על ידי חוקרי המחקר.'
          }
        />
      ) : (
        <div className="space-y-4">
          {active.map((edition) => (
            <EditionCard key={edition.id} dataset={dataset} edition={edition} />
          ))}
        </div>
      )}

      {archived.length > 0 ? (
        <details className="rounded-lg border border-line bg-surface">
          <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-medium text-ink">
            {`מהדורות בארכיון (${formatNumber(archived.length)})`}
          </summary>
          <div className="space-y-4 border-t border-line p-4">
            {archived.map((edition) => (
              <EditionCard key={edition.id} dataset={dataset} edition={edition} />
            ))}
          </div>
        </details>
      ) : null}

      {creating ? (
        <NewEditionDialog
          dataset={dataset}
          onClose={() => {
            setCreating(false);
          }}
        />
      ) : null}
    </div>
  );
}
