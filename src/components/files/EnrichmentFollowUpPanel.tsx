import { ScanEye, Workflow } from 'lucide-react';
import { useId } from 'react';
import { useOpenForMeasurement } from '../../hooks/useOpenForMeasurement';
import type { ResearchEnrichment, ResearchFileSnapshot, StudyDataset } from '../../models';
import { followUpOf, type FollowUpReference } from '../../services/enrichmentImport';
import { aoiReferenceOf, localAoiLabel } from '../../services/localMeasurement';
import { referenceChoiceLabel } from './referenceChoiceLabel';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { LtrText } from '../ui/LtrText';
import { fileBookTitle } from './fileText';
import { OpenedExports } from './OpenedExports';

const REFERENCE_TEXT: Record<Exclude<FollowUpReference['status'], 'exact' | 'confirmed' | 'approved'>, string> = {
  several: 'כמה תמונות בספרייה זהות בתוכנן. הבחירה נעשית בעמוד הניתוח.',
  none: 'אין בספרייה תמונה זהה בתוכנה. ייתכן ש-Pupil Cloud קודד אותה מחדש; השיוך נבחר ידנית בעמוד הניתוח.',
  no_image: 'בייצוא השמור אין תמונת ייחוס, ולכן אי אפשר לאמת את הקואורדינטות שלו.',
};

/**
 * מה ידוע על ייצוא שמור לקראת מדידה: הנבדק, הספר והשפה, תמונת הייחוס וה-AOI המאושר,
 * ומעבר לצעדים הבאים. דבר אינו מאושר מכאן.
 */
export function EnrichmentFollowUpPanel({
  dataset,
  snapshot,
  enrichment,
}: {
  dataset: StudyDataset;
  snapshot: ResearchFileSnapshot;
  enrichment: ResearchEnrichment;
}) {
  const headingId = useId();
  const { openForMeasurement, busy, opened } = useOpenForMeasurement();
  const { recordings, reference, approvedAoi } = followUpOf(dataset, snapshot, enrichment);
  return (
    <section aria-labelledby={headingId} className="w-full space-y-3 rounded-lg border border-line bg-surface-sunken p-3">
      <h4 id={headingId} className="text-sm font-semibold text-ink">
        לקראת מדידה
      </h4>
      <ul aria-label="ההקלטות בייצוא" className="space-y-1 text-sm">
        {recordings.map(({ recording, participantCode, book }) => (
          <li key={recording.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <LtrText mono className="font-medium text-ink">
              {participantCode ?? '–'}
            </LtrText>
            <LtrText mono className="text-xs text-ink-2">
              {recording.id}
            </LtrText>
            {book === null ? <Badge tone="pending">ממתינה לסיווג ספר ושפה</Badge> : <span>{fileBookTitle(book, dataset.stories)}</span>}
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              icon={<ScanEye size={15} aria-hidden="true" />}
              aria-label={`צפייה בפיקסציות של ${recording.id}`}
              onClick={() => void openForMeasurement(enrichment, { recordingId: recording.id })}
            >
              צפייה בפיקסציות
            </Button>
          </li>
        ))}
      </ul>
      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-ink-2">תמונת הייחוס</dt>
        <dd className="text-ink">
          {'choice' in reference
            ? `${referenceChoiceLabel(reference.choice)} – ${reference.status === 'exact' ? 'תוכן זהה; השיוך ממתין לאישור' : reference.status === 'approved' ? 'השיוך אושר לתמונה זו, ומשמש כל ייצוא שנושא אותה' : 'השיוך אושר בריצה'}`
            : REFERENCE_TEXT[reference.status]}
        </dd>
        <dt className="text-ink-2">אזורי עניין מאושרים</dt>
        <dd className="text-ink">
          {approvedAoi !== null
            ? localAoiLabel(aoiReferenceOf(approvedAoi))
            : 'choice' in reference
              ? 'לתמונה זו אין גרסת AOI מאושרת. מסמנים ומאשרים אותה בעמוד "ספרי הניסוי".'
              : 'ייקבע לאחר שיוך התמונה.'}
        </dd>
      </dl>
      <p className="text-xs leading-relaxed text-ink-2">
        בעמוד הניתוח מאשרים את שיוך התמונה, מאמתים את הקואורדינטות ומוסיפים את המקטעים לריצה. דבר אינו מאושר אוטומטית.
      </p>
      <Button
        size="sm"
        variant="primary"
        disabled={busy}
        icon={<Workflow size={15} aria-hidden="true" />}
        onClick={() => void openForMeasurement(enrichment, null)}
      >
        פתיחה בעמוד הניתוח
      </Button>
      <OpenedExports opened={opened} busy={busy} />
    </section>
  );
}
