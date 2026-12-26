import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import { useCapabilities } from '../../hooks/useWorkspace';
import type { BookPackage, ResearchFileFailure, ResearchFileSnapshot, StudyDataset } from '../../models';
import { summarizeBookStorage } from '../../services/bookLibrary';
import { formatCount, formatDateTime, formatFileSize, formatNumber, MISSING_VALUE } from '../../utils/format';
import { BOOK_SOURCE_LABELS } from '../stimuli/bookText';
import { editionTitle } from '../stimuli/stimulusText';
import { useBookLibrary } from '../stimuli/useBookLibrary';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { FileFailure } from './FileFailure';

/** אחסון הספרים (שלב 19A): מדידה לפי הרשומות, והחבילות שנרשמו. אין כאן מחיקה. */
export function BookStorageCard({ dataset, snapshot }: { dataset: StudyDataset; snapshot: ResearchFileSnapshot }) {
  const books = useBookLibrary(dataset);
  const { archivePackage } = useResearchFiles();
  const { canArchive } = useCapabilities();
  const [target, setTarget] = useState<BookPackage | null>(null);
  const [failure, setFailure] = useState<ResearchFileFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const summary = useMemo(() => summarizeBookStorage(snapshot, books), [snapshot, books]);
  const packages = [...(snapshot.packages ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const titleOf = (entry: BookPackage) => {
    const edition = dataset.stimulusEditions.find((candidate) => candidate.id === entry.editionId);
    return edition === undefined ? MISSING_VALUE : editionTitle(edition, dataset.stories);
  };
  const facts: [string, string][] = [
    ['ספרים שמורים', formatNumber(summary.storedBooks)],
    ['תמונות ייחוס', formatNumber(summary.storedImages)],
    ['נפח התמונות', formatFileSize(summary.imageBytes)],
    ['נפח קובצי ה-ZIP המקוריים', summary.archiveBytes === null ? MISSING_VALUE : formatFileSize(summary.archiveBytes)],
    ['העלאות שלא הושלמו', formatNumber(summary.incompleteUploads)],
    ['ספרים כפולים', formatNumber(summary.duplicatePackages)],
    ['קבצים חסרים', formatNumber(summary.missingFiles)],
  ];
  const isArchived = target !== null && target.archivedAt !== null;
  return (
    <Card
      title="אחסון הספרים"
      headingId="files-books-heading"
      description="הנפח מחושב מהקבצים הרשומים במחקר זה בלבד. הנפח הכולל והמקום הפנוי בפרויקט מוצגים ב-Supabase."
    >
      <div className="space-y-4">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm md:grid-cols-4">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt className="text-ink-2">{label}</dt>
              <dd className="text-base font-semibold text-ink tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <FileFailure failure={failure} />
        {snapshot.packages === null ? (
          <p className="text-sm text-ink-2">חבילות הספרים אינן זמינות לתפקיד זה, או שמיגרציה 0019 טרם הורצה. התמונות זמינות כרגיל.</p>
        ) : packages.length === 0 ? (
          <p className="text-sm text-ink-2">
            לא נרשמו חבילות ספרים. מעלים ספר בעמוד{' '}
            <Link to="/stimuli" className="font-medium text-accent-ink underline underline-offset-4">
              ספרי הניסוי
            </Link>
            .
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {packages.map((entry) => {
              const stored = entry.parts.filter((part) => part.uploadStatus === 'stored').length;
              const bytes = entry.parts.reduce((sum, part) => sum + (part.uploadStatus === 'stored' ? part.byteSize : 0), 0);
              return (
                <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium text-ink">
                      {titleOf(entry)}
                      <Badge tone={entry.status === 'complete' ? 'success' : 'warning'} dot>
                        {entry.status === 'complete' ? 'חבילה שלמה' : 'חבילה לא שלמה'}
                      </Badge>
                      {entry.archivedAt === null ? null : <Badge>בארכיון</Badge>}
                    </p>
                    <p className="text-ink-2">
                      {[
                        `גרסה ${formatNumber(entry.versionNumber)}`,
                        BOOK_SOURCE_LABELS[entry.source],
                        formatCount(entry.referenceImageIds.length, 'תמונה אחת', 'תמונות'),
                        entry.archiveCount === 0
                          ? 'ללא ZIP מקורי'
                          : `ZIP מקורי: ${formatNumber(stored)} מתוך ${formatNumber(entry.parts.length)} חלקים, ${formatFileSize(bytes)}`,
                        formatDateTime(entry.createdAt),
                      ].join(' · ')}
                    </p>
                  </div>
                  {canArchive ? (
                    <Button
                      size="sm"
                      disabled={busy}
                      aria-label={`${entry.archivedAt === null ? 'העברה לארכיון' : 'שחזור מהארכיון'}: ${titleOf(entry)}, גרסה ${formatNumber(entry.versionNumber)}`}
                      onClick={() => {
                        setTarget(entry);
                      }}
                    >
                      {entry.archivedAt === null ? 'העברה לארכיון' : 'שחזור מהארכיון'}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {target === null ? null : (
        <ConfirmDialog
          title={isArchived ? 'שחזור חבילת ספר' : 'העברת חבילת ספר לארכיון'}
          confirmLabel={isArchived ? 'שחזור' : 'העברה לארכיון'}
          onCancel={() => {
            setTarget(null);
          }}
          onConfirm={() => {
            setTarget(null);
            setBusy(true);
            void archivePackage(target, !isArchived).then((outcome) => {
              setBusy(false);
              setFailure(outcome.ok ? null : outcome.reason);
            });
          }}
        >
          {isArchived
            ? 'החבילה תחזור להיות פעילה.'
            : 'רישום החבילה וקובץ ה-ZIP המקורי לא יוצגו עוד בספרייה. דבר אינו נמחק: התמונות, אזורי העניין וקובץ המקור נשארים שמורים ותופסים נפח.'}
        </ConfirmDialog>
      )}
    </Card>
  );
}
