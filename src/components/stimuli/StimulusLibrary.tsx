import { BookPlus, CloudUpload, ImageDown } from 'lucide-react';
import { useState } from 'react';
import { useReferenceImageStore } from '../../hooks/useReferenceImageStore';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import { useCapabilities, useWorkspace } from '../../hooks/useWorkspace';
import type { StudyDataset } from '../../models';
import { buildDemoReferenceImageFiles } from '../../services/demoStimuli';
import { EMPTY_BOOK_FILTERS, filterBooks, type BookFilters } from '../../services/bookLibrary';
import { formatNumber } from '../../utils/format';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { BookFiltersBar } from './BookFiltersBar';
import { BookUploadDialog } from './BookUploadDialog';
import { EditionCard } from './EditionCard';
import { NewEditionDialog } from './NewEditionDialog';
import { useBookLibrary } from './useBookLibrary';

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
  const [uploading, setUploading] = useState(false);
  const [filters, setFilters] = useState<BookFilters>(EMPTY_BOOK_FILTERS);
  const { snapshot, canStore } = useResearchFiles();
  const canUpload = canStore('stimuli');
  const books = useBookLibrary(dataset);
  const active = books.filter((book) => book.edition.archivedOn === null);
  const shown = filterBooks(active, filters);
  const archived = books.filter((book) => book.edition.archivedOn !== null);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        {canEdit ? (
          <Button
            variant="primary"
            icon={<CloudUpload size={16} aria-hidden="true" />}
            disabled={!canUpload}
            onClick={() => {
              setUploading(true);
            }}
          >
            העלאת ספר לענן
          </Button>
        ) : null}
        {canEdit ? (
          <Button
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
      {canEdit && snapshot !== null && !snapshot.enabled.stimuli ? (
        <p className="text-sm text-ink-2">
          שמירת ספרים בענן כבויה במחקר זה. צוות המחקר מפעיל אותה ב-Supabase. עד אז אפשר לרשום מהדורה חדשה ולבחור את התמונות
          מהמכשיר בכל ביקור.
        </p>
      ) : null}
      {active.length > 1 ? <BookFiltersBar dataset={dataset} filters={filters} onChange={setFilters} /> : null}

      {active.length === 0 ? (
        <EmptyState
          title="אין עדיין מהדורות בספרייה"
          description={
            canEdit
              ? 'מעלים כל ספר פעם אחת, והוא זמין לחברי המחקר מכל מכשיר.'
              : 'מהדורות יתווספו על ידי חוקרי המחקר.'
          }
        />
      ) : shown.length === 0 ? (
        <EmptyState compact title="אין ספרים שמתאימים לסינון" description="אפשר לשנות את הסינון או לנקות אותו." />
      ) : (
        <div className="space-y-4">
          {shown.map((book) => (
            <EditionCard key={book.edition.id} dataset={dataset} book={book} />
          ))}
        </div>
      )}

      {archived.length > 0 ? (
        <details className="rounded-lg border border-line bg-surface">
          <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-medium text-ink">
            {`מהדורות בארכיון (${formatNumber(archived.length)})`}
          </summary>
          <div className="space-y-4 border-t border-line p-4">
            {archived.map((book) => (
              <EditionCard key={book.edition.id} dataset={dataset} book={book} />
            ))}
          </div>
        </details>
      ) : null}

      {uploading ? (
        <BookUploadDialog
          dataset={dataset}
          onClose={() => {
            setUploading(false);
          }}
        />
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
