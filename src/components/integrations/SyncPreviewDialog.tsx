import { Check, FlaskConical, RefreshCw, X } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import type {
  StudyDataset,
  SyncDecision,
  SyncPreviewCategory,
  SyncPreviewItem,
  WriteFailureReason,
} from '../../models';
import { isApprovable, SYNC_PREVIEW_CATEGORIES } from '../../services/pupilCloudSync';
import { cn } from '../../utils/cn';
import { formatDate, formatDuration, formatNumber } from '../../utils/format';
import {
  CONDITION_TYPE_LABELS,
  SYNC_DECISION_LABELS,
  SYNC_PREVIEW_CATEGORY_DESCRIPTIONS,
  SYNC_PREVIEW_CATEGORY_LABELS,
  SYNC_PREVIEW_REASON_LABELS,
} from '../../utils/labels';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { LtrText } from '../ui/LtrText';
import { Modal } from '../ui/Modal';

const CATEGORY_TONES: Record<SyncPreviewCategory, BadgeTone> = {
  new: 'accent',
  linked: 'neutral',
  duplicate: 'warning',
  unmatched_participant: 'danger',
  ambiguous: 'warning',
  metadata_conflict: 'danger',
};

function Unknown({ children }: { children: ReactNode }) {
  return <span className="text-ink-3">{children}</span>;
}

interface ItemProps {
  item: SyncPreviewItem;
  dataset: StudyDataset;
  decision: SyncDecision | undefined;
  canDecide: boolean;
  onDecide: (key: string, decision: SyncDecision | null) => void;
}

function PreviewItem({ item, dataset, decision, canDecide, onDecide }: ItemProps) {
  const { candidate } = item;
  const approvable = isApprovable(item);
  const session = item.match
    ? dataset.sessions.find((entry) => entry.id === item.match?.sessionId)
    : undefined;
  const isDecidable = approvable || item.category === 'ambiguous';
  const decisionLabel = SYNC_DECISION_LABELS[decision ?? 'pending'];

  return (
    <li
      className={cn(
        'rounded-md border px-3 py-2.5',
        decision === 'approved'
          ? 'border-accent bg-accent-soft'
          : decision === 'rejected'
            ? 'border-line bg-surface-sunken'
            : 'border-line bg-surface',
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-64 space-y-1 text-sm">
          <p className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <span>
              <span className="text-ink-2">נבדק: </span>
              {candidate.participantLabel === null ? (
                <Unknown>לא נרשם</Unknown>
              ) : (
                <LtrText mono className="font-semibold text-ink">
                  {candidate.participantLabel}
                </LtrText>
              )}
            </span>
            <span>
              <span className="text-ink-2">תאריך: </span>
              {candidate.recordedOn === null ? (
                <Unknown>לא ידוע</Unknown>
              ) : (
                <LtrText>{formatDate(candidate.recordedOn)}</LtrText>
              )}
            </span>
            <span>
              <span className="text-ink-2">תנאי: </span>
              {candidate.conditionType === null ? (
                <Unknown>לא סומן</Unknown>
              ) : (
                CONDITION_TYPE_LABELS[candidate.conditionType]
              )}
            </span>
            <span>
              <span className="text-ink-2">משך: </span>
              {candidate.durationSeconds === null ? (
                <Unknown>לא ידוע</Unknown>
              ) : (
                <LtrText>{formatDuration(candidate.durationSeconds)}</LtrText>
              )}
            </span>
          </p>
          <p className="text-xs text-ink-3">
            מזהה ב-Pupil Cloud: <LtrText mono>{candidate.cloudId}</LtrText>
            {item.existingRecordingId === null ? null : (
              <>
                {' · '}הפניה במחקר: <LtrText mono>{item.existingRecordingId}</LtrText>
              </>
            )}
          </p>
          {item.match ? (
            <p className="text-xs text-ink-2">
              ישויך לנבדק <LtrText mono>{item.match.participantCode}</LtrText>
              {session ? `, מפגש ${formatNumber(session.sequence)}` : null}
              {candidate.conditionType === null
                ? null
                : `, תנאי ${CONDITION_TYPE_LABELS[candidate.conditionType]}`}
            </p>
          ) : null}
          {item.category === 'ambiguous' && item.possibleCodes.length > 0 ? (
            <p className="text-xs text-ink-2">
              קודים אפשריים במחקר:{' '}
              {item.possibleCodes.map((code, index) => (
                <span key={code}>
                  {index > 0 ? ', ' : null}
                  <LtrText mono>{code}</LtrText>
                </span>
              ))}
              . אף אחד מהם אינו נבחר אוטומטית.
            </p>
          ) : null}
          <ul className="flex flex-wrap gap-1 pt-0.5">
            {item.reasons.map((reason) => (
              <li key={reason}>
                <Badge tone={CATEGORY_TONES[item.category]}>{SYNC_PREVIEW_REASON_LABELS[reason]}</Badge>
              </li>
            ))}
          </ul>
        </div>

        {isDecidable ? (
          <div className="flex shrink-0 flex-col items-end gap-1.5">
            <span className="text-xs text-ink-2" aria-live="polite">
              {decisionLabel}
            </span>
            {canDecide ? (
              <div
                role="group"
                aria-label={`החלטה על ההקלטה ${candidate.cloudId}`}
                className="flex gap-1.5"
              >
                {approvable ? (
                  <Button
                    size="sm"
                    variant={decision === 'approved' ? 'primary' : 'secondary'}
                    aria-pressed={decision === 'approved'}
                    icon={<Check size={15} aria-hidden="true" />}
                    onClick={() => {
                      onDecide(item.key, decision === 'approved' ? null : 'approved');
                    }}
                  >
                    אישור
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  aria-pressed={decision === 'rejected'}
                  icon={<X size={15} aria-hidden="true" />}
                  onClick={() => {
                    onDecide(item.key, decision === 'rejected' ? null : 'rejected');
                  }}
                >
                  דחייה
                </Button>
              </div>
            ) : null}
            {canDecide && !approvable ? (
              <span className="max-w-48 text-end text-2xs text-ink-3">
                התאמה עמומה אינה ניתנת לאישור
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

interface CategorySectionProps {
  category: SyncPreviewCategory;
  items: readonly SyncPreviewItem[];
  children: ReactNode;
}

function CategorySection({ category, items, children }: CategorySectionProps) {
  const headingId = useId();
  const heading = (
    <>
      <span>{SYNC_PREVIEW_CATEGORY_LABELS[category]}</span>
      <Badge tone={CATEGORY_TONES[category]}>{formatNumber(items.length)}</Badge>
    </>
  );
  return (
    <section aria-labelledby={headingId} className="space-y-2">
      <h3
        id={headingId}
        className="flex items-center gap-2 text-[0.9375rem] font-semibold text-ink"
      >
        {heading}
      </h3>
      <p className="text-xs leading-relaxed text-ink-2">
        {SYNC_PREVIEW_CATEGORY_DESCRIPTIONS[category]}
      </p>
      {children}
    </section>
  );
}

interface SyncPreviewDialogProps {
  items: readonly SyncPreviewItem[];
  dataset: StudyDataset;
  decisions: ReadonlyMap<string, SyncDecision>;
  onDecide: (key: string, decision: SyncDecision | null) => void;
  /** אישור ודחייה – לחוקרים ולמנהלי מחקר בלבד. */
  canDecide: boolean;
  /** הנתונים סינתטיים (מצב הדגמה). */
  isSimulated: boolean;
  /** מספר ההקלטות שאושרו ועדיין ניתנות לשמירה. */
  approvedCount: number;
  onSync: () => void;
  isSyncing: boolean;
  syncFailure: WriteFailureReason | null;
  /** התצוגה המקדימה אינה תואמת עוד את הנתונים, ויש לחפש מחדש. */
  isOutdated: boolean;
  onRefresh: () => void;
  onClose: () => void;
}

/**
 * תצוגה מקדימה של סנכרון הקלטות מ-Pupil Cloud. הרכיב מציג את הסיווג בלבד ואינו
 * שומר דבר: כל הקלטה חדשה מאושרת או נדחית בנפרד, התאמה עמומה אינה ניתנת לאישור,
 * והשמירה מתבצעת רק בלחיצה מפורשת על "סנכרון".
 */
export function SyncPreviewDialog({
  items,
  dataset,
  decisions,
  onDecide,
  canDecide,
  isSimulated,
  approvedCount,
  onSync,
  isSyncing,
  syncFailure,
  isOutdated,
  onRefresh,
  onClose,
}: SyncPreviewDialogProps) {
  const rejectedCount = items.filter((item) => decisions.get(item.key) === 'rejected').length;
  const decidable = items.filter((item) => isApprovable(item) || item.category === 'ambiguous');
  const pendingCount = decidable.filter((item) => !decisions.has(item.key)).length;

  return (
    <Modal
      variant="panel"
      title="תצוגה מקדימה של סנכרון הקלטות"
      description={
        canDecide
          ? 'יש לאשר או לדחות כל הקלטה חדשה בנפרד. דבר אינו נשמר לפני לחיצה על "סנכרון".'
          : 'תצוגה לקריאה בלבד: התפקיד שלך במחקר אינו מתיר שיוך הקלטות.'
      }
      onClose={onClose}
      closeLabel="סגירת התצוגה המקדימה"
      footer={
        <>
          <p className="me-auto text-sm text-ink-2" role="status">
            אושרו {formatNumber(approvedCount)} · נדחו {formatNumber(rejectedCount)} · ממתינות{' '}
            {formatNumber(pendingCount)}
          </p>
          <Button onClick={onClose}>סגירה</Button>
          {canDecide ? (
            <Button
              variant="primary"
              disabled={approvedCount === 0 || isSyncing || isOutdated}
              aria-busy={isSyncing}
              onClick={onSync}
            >
              סנכרון {formatNumber(approvedCount)} הקלטות שאושרו
            </Button>
          ) : null}
        </>
      }
    >
      <div className="space-y-6">
        {isSimulated ? (
          <p className="flex items-start gap-2 rounded-md border border-warning-line bg-warning-soft px-3 py-2 text-sm text-warning-ink">
            <FlaskConical size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              מצב הדגמה: הרשימה סינתטית ונבנתה מנתוני ההדגמה. לא בוצעה פנייה ל-Pupil Cloud.
            </span>
          </p>
        ) : null}
        <SaveFeedback failure={syncFailure} />
        {isOutdated ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger-line bg-danger-soft px-3 py-2 text-sm text-danger-ink"
          >
            <span>
              נתוני המחקר השתנו מאז החיפוש, ואחת ההקלטות שאושרו אינה מתאימה עוד לשיוך. דבר לא
              נשמר. יש לחפש מחדש ולבדוק את ההחלטות.
            </span>
            <Button size="sm" icon={<RefreshCw size={15} aria-hidden="true" />} onClick={onRefresh}>
              חיפוש מחדש
            </Button>
          </div>
        ) : null}

        {items.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line-strong px-4 py-8 text-center text-sm text-ink-2">
            לא נמצאו הקלטות בסביבת העבודה של המחקר.
          </p>
        ) : (
          SYNC_PREVIEW_CATEGORIES.map((category) => {
            const categoryItems = items.filter((item) => item.category === category);
            if (categoryItems.length === 0) return null;
            const list = (
              <ul className="space-y-2">
                {categoryItems.map((item) => (
                  <PreviewItem
                    key={item.key}
                    item={item}
                    dataset={dataset}
                    decision={decisions.get(item.key)}
                    canDecide={canDecide}
                    onDecide={onDecide}
                  />
                ))}
              </ul>
            );
            return (
              <CategorySection key={category} category={category} items={categoryItems}>
                {category === 'linked' ? (
                  // הקלטות מקושרות אינן דורשות החלטה, ולכן הרשימה מקופלת.
                  <details className="rounded-md border border-line">
                    <summary className="min-h-10 cursor-pointer px-3 py-2 text-sm text-ink-2 hover:bg-surface-hover">
                      הצגת {formatNumber(categoryItems.length)} ההקלטות המקושרות
                    </summary>
                    <div className="border-t border-line p-2">{list}</div>
                  </details>
                ) : (
                  list
                )}
              </CategorySection>
            );
          })
        )}
      </div>
    </Modal>
  );
}
