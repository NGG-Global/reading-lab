import type { ReactNode } from 'react';
import type { PupilGroupReport } from '../../services/gazeImport';
import type { LocalAoiSetup } from '../../services/localMeasurement';
import { formatNumber, MISSING_VALUE } from '../../utils/format';
import { LOCAL_AOI_BLOCKER_LABELS, PUPIL_MAPPER_VARIANT_LABELS } from '../../utils/labels';
import { LibraryImagePreview } from '../stimuli/LibraryImagePreview';
import { Badge } from '../ui/Badge';
import { LtrText } from '../ui/LtrText';

function dimensions(width: number | null, height: number | null): ReactNode {
  return width === null || height === null ? MISSING_VALUE : <LtrText>{`${String(width)} × ${String(height)} px`}</LtrText>;
}

/** העובדות על תיקיית ההעשרה ותמונת הייחוס שלה, מהקבצים ומהספרייה, בלי פירוש. */
export function EnrichmentFacts({
  report,
  setup,
  folder,
}: {
  report: PupilGroupReport;
  setup: LocalAoiSetup;
  folder: string;
}) {
  const exported = report.group.referenceImage;
  const { image, approved } = setup;
  const rows: [string, ReactNode][] = [
    ['תיקיית ההעשרה', <LtrText key="folder" className="whitespace-normal break-all">{folder}</LtrText>],
    ['סוג המיפוי', report.analysis.variant === null ? MISSING_VALUE : PUPIL_MAPPER_VARIANT_LABELS[report.analysis.variant]],
    ['מידות התמונה בספרייה', dimensions(image?.widthPx ?? null, image?.heightPx ?? null)],
    ['מידות התמונה בייצוא', dimensions(exported?.widthPx ?? null, exported?.heightPx ?? null)],
    [
      'התאמת גיבוב התמונה',
      image === null || exported === null ? (
        MISSING_VALUE
      ) : exported.sha256 === image.sha256 ? (
        <Badge key="hash" tone="success">תוכן זהה</Badge>
      ) : (
        <Badge key="hash" tone="warning">תוכן שונה – נדרשת השוואה בעין</Badge>
      ),
    ],
    ['כיוון הצירים המונח', 'מהפינה השמאלית העליונה: X ימינה, Y למטה, בפיקסלים של התמונה'],
    [
      'גרסת AOI מאושרת',
      approved === null ? (
        MISSING_VALUE
      ) : (
        <span key="aoi">
          גרסה {formatNumber(approved.versionNumber)} · <LtrText mono>{approved.geometrySha256.slice(0, 12)}</LtrText>
        </span>
      ),
    ],
  ];
  return (
    <div className="space-y-2">
      <dl aria-label="נתוני התמונה והייצוא" className="text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-3 border-b border-line py-1.5 last:border-b-0">
            <dt className="shrink-0 text-ink-2">{label}</dt>
            <dd className="min-w-0 text-end text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      {image === null ? null : <LibraryImagePreview image={image} />}
      {setup.blockers.length === 0 ? null : (
        <ul className="space-y-1 text-sm text-warning-ink">
          {setup.blockers.map((blocker) => (
            <li key={blocker}>{LOCAL_AOI_BLOCKER_LABELS[blocker]}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
