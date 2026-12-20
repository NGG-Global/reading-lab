import type { AoiSet, ReferenceImage } from '../../models';
import { aoiSetIntegrity } from '../../services/aoiSets';
import { cn } from '../../utils/cn';
import { formatDateTime, formatNumber } from '../../utils/format';
import { AOI_INTEGRITY_LABELS, AOI_SET_FIELD_LABELS, AOI_SET_STATUS_LABELS } from '../../utils/labels';
import { RecordingHistory } from '../recordings/RecordingHistory';
import { Badge } from '../ui/Badge';
import { LtrText } from '../ui/LtrText';

interface AoiVersionPanelProps {
  sets: readonly AoiSet[];
  image: ReferenceImage;
  currentId: string | null;
  /** גרסת הרשומה של הגרסה המוצגת, לטעינת ההיסטוריה מחדש לאחר שמירה. */
  currentRecordVersion: number | null;
  onOpen: (setId: string) => void;
}

const STATUS_TONE = {
  draft: 'neutral',
  reviewed: 'info',
  approved: 'success',
  superseded: 'neutral',
} as const;

function Actor({ label, code, at }: { label: string; code: string | null; at: string | null }) {
  if (code === null) return null;
  return (
    <li>
      {`${label}: `}
      <LtrText mono>{code}</LtrText>
      {at === null ? null : (
        <>
          {' · '}
          <LtrText>{formatDateTime(at)}</LtrText>
        </>
      )}
    </li>
  );
}

/**
 * גרסאות ההגדרה של התמונה, מהחדשה לישנה: מצב, מי יצר/ה, ערך/ה, בדק/ה ואישר/ה ומתי,
 * וגיבוב הגיאומטריה. גרסה מאושרת או מוחלפת אינה משתנה לעולם; גרסה חדשה מתחילה כטיוטה.
 */
export function AoiVersionPanel({ sets, image, currentId, currentRecordVersion, onOpen }: AoiVersionPanelProps) {
  if (sets.length === 0) {
    return <p className="text-sm text-ink-2">לתמונה זו עדיין אין הגדרות AOI.</p>;
  }
  const ordered = [...sets].sort((a, b) => b.versionNumber - a.versionNumber);
  const current = ordered.find((set) => set.id === currentId);
  return (
    <div className="space-y-3">
      <ol className="space-y-2">
        {ordered.map((set) => {
          const integrity = aoiSetIntegrity(set, image);
          const isCurrent = set.id === currentId;
          const successor = sets.find((entry) => entry.id === set.supersededBySetId);
          const basedOn = sets.find((entry) => entry.id === set.basedOnSetId);
          return (
            <li
              key={set.id}
              className={cn('rounded-md border p-2.5 text-sm', isCurrent ? 'border-accent bg-accent-soft' : 'border-line bg-surface')}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-ink">{`גרסה ${formatNumber(set.versionNumber)}`}</span>
                <Badge tone={STATUS_TONE[set.status]} dot>
                  {AOI_SET_STATUS_LABELS[set.status]}
                </Badge>
                {set.archivedOn === null ? null : <Badge tone="neutral">בארכיון</Badge>}
                {isCurrent ? (
                  <span className="text-xs text-accent-ink">מוצגת</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onOpen(set.id);
                    }}
                    className="ms-auto min-h-10 rounded-md px-2 text-[0.8125rem] font-medium text-accent-ink hover:bg-surface-hover"
                  >
                    {`הצגת גרסה ${formatNumber(set.versionNumber)}`}
                  </button>
                )}
              </div>
              <ul className="mt-1.5 space-y-0.5 text-xs text-ink-2">
                <li>{`${formatNumber(set.regions.length)} אזורים · ${formatNumber(set.resolutions.length)} הכרעות חפיפה`}</li>
                <Actor label="נוצרה" code={set.createdBy} at={set.createdAt} />
                <Actor label="נערכה" code={set.editedBy} at={set.editedAt} />
                <Actor label="נבדקה" code={set.reviewedBy} at={set.reviewedAt} />
                <Actor label="אושרה" code={set.approvedBy} at={set.approvedAt} />
                {set.supersededAt === null ? null : (
                  <li>
                    {`הוחלפה${successor ? ` בגרסה ${formatNumber(successor.versionNumber)}` : ''} · `}
                    <LtrText>{formatDateTime(set.supersededAt)}</LtrText>
                  </li>
                )}
                {basedOn === undefined ? null : <li>{`מבוססת על גרסה ${formatNumber(basedOn.versionNumber)}`}</li>}
                <li>
                  {'גיבוב הגיאומטריה: '}
                  <LtrText mono>{set.geometrySha256.slice(0, 16)}</LtrText>
                </li>
              </ul>
              {integrity.length > 0 ? (
                <ul role="alert" className="mt-1.5 space-y-0.5 text-xs text-danger-ink">
                  {integrity.map((issue) => (
                    <li key={issue}>{AOI_INTEGRITY_LABELS[issue]}</li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>
      {current ? (
        <details className="rounded-md border border-line">
          <summary className="flex min-h-11 cursor-pointer items-center px-3 text-sm font-medium text-ink">
            {`היסטוריית השינויים של גרסה ${formatNumber(current.versionNumber)}`}
          </summary>
          <div className="border-t border-line p-3">
            <RecordingHistory
              recordingId={current.id}
              version={currentRecordVersion}
              entity="aoiSet"
              fieldLabels={AOI_SET_FIELD_LABELS}
              emptySessionMessage="לא נרשמו שינויים בגרסה זו בהפעלה הנוכחית."
            />
          </div>
        </details>
      ) : null}
    </div>
  );
}
