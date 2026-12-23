import { CloudDownload, SearchCheck } from 'lucide-react';
import { useState } from 'react';
import { useDataAcquisition } from '../../hooks/dataAcquisitionContext';
import type { Recording, ResearchFileSnapshot, StudyDataset } from '../../models';
import { defaultAcquisitionKinds, planAcquisition, summarizePlan, type AcquisitionBlocker } from '../../services/dataAcquisition';
import { storableRecordingKinds, storedBytes } from '../../services/researchFiles';
import { formatCount, formatFileSize, formatNumber } from '../../utils/format';
import { ACQUISITION_BLOCKER_LABELS, RESEARCH_FILE_KIND_LABELS } from '../../utils/labels';
import type { RecordingDataKind } from '../../utils/researchFileKinds';
import { checkFailureText } from '../files/acquisitionText';
import { Button } from '../ui/Button';
import { CheckboxField } from '../ui/CheckboxField';
import { LtrText } from '../ui/LtrText';
import { Modal } from '../ui/Modal';

const KIND_HINTS: Partial<Record<RecordingDataKind, string>> = {
  raw_fixations: 'בקואורדינטות של מצלמת הסצנה. אינם מחליפים קיבועים ממופים ואינם משמשים למדידה.',
  raw_events: 'שמות האירועים מגיעים מ-Pupil Cloud כפי שהוזנו שם. אין לשמור קובץ שיש בו שם של משתתף/ת.',
  raw_gaze: 'הקובץ הגדול ביותר, לרוב. אינו משמש כעת לחישוב.',
};

interface AcquisitionDialogProps {
  dataset: StudyDataset;
  snapshot: ResearchFileSnapshot;
  recordings: readonly Recording[];
  /** `false` – השלמת נתונים חסרים בלבד, בלי אפשרות למשוך שוב. */
  allowRefresh: boolean;
  onClose: () => void;
}

/** תצוגה מקדימה של משיכה, להקלטה אחת או לכמה: מה יימשך, מה כבר שמור ומה חסום. */
export function AcquisitionDialog({ dataset, snapshot, recordings, allowRefresh, onClose }: AcquisitionDialogProps) {
  const { checks, isChecking, checkFailure, checkRecordings, start } = useDataAcquisition();
  const [kinds, setKinds] = useState<ReadonlySet<RecordingDataKind>>(() => new Set(defaultAcquisitionKinds(snapshot)));
  const [refresh, setRefresh] = useState(false);
  const available = storableRecordingKinds(snapshot);
  const chosen = available.filter((kind) => kinds.has(kind));
  const plan = planAcquisition(dataset, snapshot, recordings, chosen, { checks, refresh });
  const summary = summarizePlan(plan);
  const blocked = plan.filter((entry) => entry.blocker !== null);
  const reasons = Object.keys(summary.blocked) as AcquisitionBlocker[];
  const unchecked = recordings.filter((entry) => entry.pupilCloudId !== null && !checks.has(entry.id)).length;

  return (
    <Modal
      title={allowRefresh ? 'משיכת נתונים מ-Pupil Cloud' : 'משיכת נתונים חסרים'}
      description="הייצוא יורד בלי וידאו ונבדק בדפדפן, ונשמרים רק הקבצים שסומנו. דבר אינו משתנה ב-Pupil Cloud."
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>ביטול</Button>
          <Button
            variant="primary"
            icon={<CloudDownload size={16} aria-hidden="true" />}
            disabled={summary.ready === 0 || isChecking}
            onClick={() => {
              start(plan.filter((entry) => entry.blocker === null).map((entry) => ({ recordingId: entry.recording.id, kinds: entry.kinds, refresh })));
              onClose();
            }}
          >
            {`משיכה ושמירה (${formatCount(summary.ready, 'הקלטה אחת', 'הקלטות')})`}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <fieldset>
          <legend className="text-sm font-semibold text-ink">הנתונים לשמירה</legend>
          <div className="mt-1 space-y-1">
            {available.map((kind) => (
              <CheckboxField
                key={kind}
                checked={kinds.has(kind)}
                {...(KIND_HINTS[kind] === undefined ? {} : { hint: KIND_HINTS[kind] })}
                onChange={(on) => {
                  setKinds((current) => {
                    const next = new Set(current);
                    if (on) next.add(kind);
                    else next.delete(kind);
                    return next;
                  });
                }}
              >
                {RESEARCH_FILE_KIND_LABELS[kind]}
              </CheckboxField>
            ))}
          </div>
          {snapshot.acquisitions === null ? (
            <p className="mt-2 text-xs text-ink-2">סוגים נוספים ויומן המשיכות יהיו זמינים לאחר הרצת מיגרציה 0016.</p>
          ) : null}
        </fieldset>
        {allowRefresh ? (
          <CheckboxField
            checked={refresh}
            hint="תוכן שונה נשמר כגרסה חדשה, והקובץ הקודם נשאר. תוכן זהה אינו נשמר שוב."
            onChange={setRefresh}
          >
            למשוך שוב גם נתונים שכבר שמורים
          </CheckboxField>
        ) : null}
        <dl aria-label="סיכום לפני המשיכה" className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 rounded-md border border-line bg-surface-sunken px-3 py-2 text-sm">
          <dt className="text-ink-2">הקלטות שנבחרו</dt>
          <dd className="tabular-nums">{formatNumber(summary.selected)}</dd>
          <dt className="text-ink-2">הקלטות למשיכה</dt>
          <dd className="tabular-nums">{formatNumber(summary.ready)}</dd>
          <dt className="text-ink-2">קבצים למשיכה</dt>
          <dd className="tabular-nums">{formatNumber(summary.filesToStore)}</dd>
          <dt className="text-ink-2">קבצים גולמיים שכבר שמורים</dt>
          <dd className="tabular-nums">{formatNumber(summary.filesStored)}</dd>
          <dt className="text-ink-2">נפח שמירה משוער</dt>
          <dd>
            {summary.ready === 0 ? '–' : summary.estimatedBytes === null ? 'לא ידוע' : `כ-${formatFileSize(summary.estimatedBytes)}`}
          </dd>
          <dt className="text-ink-2">נפח שבשימוש במאגר</dt>
          <dd>{formatFileSize(storedBytes(snapshot.files))}</dd>
        </dl>
        <p className="text-xs leading-relaxed text-ink-2">
          ההערכה מבוססת על קבצים מאותו סוג שכבר שמורים במחקר ועל משך ההקלטה. גודל ההורדה עצמה אינו נמסר מראש; ארכיון מעל
          200MB אינו נמשך. קיבועים ממופים אינם חלק מהייצוא הזה: הם מיובאים עם ההעשרה, במרכז הקבצים.
        </p>
        {reasons.length === 0 ? null : (
          <details className="rounded-md border border-line px-3 py-2 text-sm">
            <summary className="min-h-10 cursor-pointer content-center font-medium text-ink">
              {`לא יימשכו: ${formatCount(blocked.length, 'הקלטה אחת', 'הקלטות')} (${reasons
                .map((reason) => `${ACQUISITION_BLOCKER_LABELS[reason]}: ${formatNumber(summary.blocked[reason] ?? 0)}`)
                .join('; ')})`}
            </summary>
            <ul className="scroll-thin relative mt-1 max-h-48 space-y-0.5 overflow-y-auto text-ink-2">
              {blocked.map((entry) => (
                <li key={entry.recording.id}>
                  <LtrText mono>{entry.recording.id}</LtrText>
                  {entry.blocker === null ? '' : ` – ${ACQUISITION_BLOCKER_LABELS[entry.blocker]}`}
                </li>
              ))}
            </ul>
          </details>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button
            size="sm"
            icon={<SearchCheck size={15} aria-hidden="true" />}
            disabled={isChecking}
            onClick={() => void checkRecordings(recordings)}
          >
            {isChecking ? 'בודק ב-Pupil Cloud…' : 'בדיקת נתונים זמינים בענן'}
          </Button>
          <p role="status" className="text-sm text-ink-2">
            {unchecked === 0 ? 'כל ההקלטות המקושרות נבדקו בביקור זה.' : `טרם נבדקו בענן: ${formatNumber(unchecked)}. הבדיקה אינה חובה.`}
          </p>
        </div>
        {checkFailure === null ? null : (
          <p role="alert" className="text-sm text-danger-ink">
            {checkFailureText(checkFailure)}
          </p>
        )}
      </div>
    </Modal>
  );
}
