import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { DiscoveredRecording, OnboardingPlan } from '../../models';
import { cloudIdKey } from '../../services/pupilCloudSync';
import type { SyncRunReport, SyncRunState } from '../../services/recordingSyncRun';
import { formatDate, formatNumber } from '../../utils/format';
import {
  PUPIL_CLOUD_FAILURE_MESSAGES,
  PUPIL_SERVICE_REASON_MESSAGES,
  SYNC_ISSUE_LABELS,
} from '../../utils/labels';
import { CheckboxField } from '../ui/CheckboxField';
import { LtrText } from '../ui/LtrText';
import { Meter } from '../ui/Meter';

interface OnboardingImportSummaryProps {
  plan: OnboardingPlan;
  isSimulated: boolean;
  /** הסבר מדוע הייבוא חסום (למשל מחקר סינתטי), או `null`. */
  importBlockedReason: string | null;
  run: SyncRunState;
  confirmed: boolean;
  onConfirmedChange: (confirmed: boolean) => void;
  canDecide: boolean;
}

function RecordingName({ recording }: { recording: DiscoveredRecording | undefined }) {
  if (!recording) return <span>הקלטה</span>;
  return (
    <span>
      {recording.participantCode === null ? (
        'ללא קוד'
      ) : (
        <LtrText mono>{recording.participantCode}</LtrText>
      )}
      {recording.localDate ? (
        <>
          {' · '}
          <LtrText>{formatDate(recording.localDate)}</LtrText>
        </>
      ) : null}
      {recording.localTime ? (
        <>
          {' · '}
          <LtrText>{recording.localTime.slice(0, 5)}</LtrText>
        </>
      ) : null}
    </span>
  );
}

function RunReport({
  report,
  findRecording,
}: {
  report: SyncRunReport;
  findRecording: (id: string) => DiscoveredRecording | undefined;
}) {
  const completed = report.status === 'completed';
  return (
    <div
      role={completed ? 'status' : 'alert'}
      className={
        completed
          ? 'space-y-1.5 rounded-md border border-line bg-success-soft px-3 py-2.5 text-sm text-success-ink'
          : 'space-y-1.5 rounded-md border border-danger-line bg-danger-soft px-3 py-2.5 text-sm text-danger-ink'
      }
    >
      <p className="flex items-start gap-2 font-medium">
        {completed ? (
          <CheckCircle2 size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
        ) : (
          <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
        )}
        <span>
          {completed ? 'הייבוא הושלם.' : 'הייבוא נעצר.'} נוצרו{' '}
          {formatNumber(report.created.recordings)} הפניות להקלטות,{' '}
          {formatNumber(report.created.participants)} נבדקים חדשים ו-
          {formatNumber(report.created.sessions)} ניסויים חדשים.
        </span>
      </p>
      {report.alreadySynced > 0 ? (
        <p>{formatNumber(report.alreadySynced)} הקלטות כבר היו מסונכרנות ולא נוספו שוב.</p>
      ) : null}
      {report.archivedReferences > 0 ? (
        <p>
          ל-{formatNumber(report.archivedReferences)} הקלטות יש הפניה שהועברה לארכיון, ולכן לא
          נוספה הפניה חדשה. יש לבדוק אותן ידנית.
        </p>
      ) : null}
      {report.stopFailure ? (
        <p>
          {report.stopReason
            ? PUPIL_SERVICE_REASON_MESSAGES[report.stopReason]
            : PUPIL_CLOUD_FAILURE_MESSAGES[report.stopFailure]}{' '}
          {report.notSaved > 0
            ? `${formatNumber(report.notSaved)} הקלטות שנבחרו לא נשמרו. מה שנשמר לפני העצירה נשאר שמור, וסנכרון חוזר בטוח.`
            : null}
        </p>
      ) : null}
      {report.refused.length > 0 ? (
        <ul className="list-disc space-y-0.5 ps-5">
          {report.refused.map((item) => (
            <li key={item.recordingId}>
              <RecordingName recording={findRecording(item.recordingId)} />
              {' – '}
              {item.issue ? SYNC_ISSUE_LABELS[item.issue] : 'נדחתה'}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * שלב "אישור וייבוא": מה בדיוק ייווצר, אישור מפורש, ומהלך הייבוא. דבר אינו נשמר
 * לפני האישור, ורשומות קיימות אינן משתנות.
 */
export function OnboardingImportSummary({
  plan,
  isSimulated,
  importBlockedReason,
  run,
  confirmed,
  onConfirmedChange,
  canDecide,
}: OnboardingImportSummaryProps) {
  const { selection } = plan;
  const newParticipants = plan.participants.filter(
    (group) =>
      group.resolution.kind === 'create' &&
      group.sessions.some((session) => session.recordings.some((entry) => entry.selected)),
  );
  const newSessions = plan.participants.flatMap((group) =>
    group.sessions
      .filter(
        (session) =>
          session.resolution.kind === 'create' &&
          session.recordings.some((entry) => entry.selected),
      )
      .map((session) => ({ group, session })),
  );
  const recordingsById = new Map(
    plan.participants.flatMap((group) =>
      group.sessions.flatMap((session) =>
        session.recordings.map((entry) => [cloudIdKey(entry.recording.cloudId), entry.recording] as const),
      ),
    ),
  );

  return (
    <div className="space-y-4">
      <div className="rounded-md border border-line bg-surface-sunken px-3 py-2.5 text-sm leading-relaxed text-ink">
        <p className="font-medium">
          ייבוא {formatNumber(selection.recordings)} הקלטות
          {selection.manual > 0 ? ` (מתוכן ${formatNumber(selection.manual)} בשיוך ידני)` : ''}.
        </p>
        <p className="mt-1">
          ייווצרו {formatNumber(selection.participants)} נבדקים חדשים ו-
          {formatNumber(selection.sessions)} ניסויים חדשים. כל ההקלטות יישמרו ללא ספר וללא שפה,
          ויסומנו "ממתינה לסיווג ספר". רשומות קיימות אינן משתנות: סיווגים, דגלי איכות, מיפוי
          וסימון אזורי עניין נשארים כפי שהם.
        </p>
        {isSimulated ? (
          <p className="mt-1 text-ink-2">מצב הדגמה: השמירה מתבצעת בזיכרון הדפדפן בלבד.</p>
        ) : (
          <p className="mt-1 text-ink-2">
            השרת קורא מחדש את פרטי כל הקלטה ב-Pupil Cloud ומוודא שהיא שייכת לפרויקט המחקר לפני
            השמירה. ההקלטות נשלחות בקבוצות של עד 25; כל קבוצה נשמרת בשלמותה או שאינה נשמרת כלל.
          </p>
        )}
      </div>

      {newParticipants.length > 0 ? (
        <section aria-label="נבדקים שייווצרו" className="text-sm">
          <h4 className="font-medium text-ink">נבדקים שייווצרו</h4>
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
            {newParticipants.map((group) => (
              <LtrText key={group.key} mono>
                {group.code ?? ''}
              </LtrText>
            ))}
          </p>
        </section>
      ) : null}
      {newSessions.length > 0 ? (
        <section aria-label="ניסויים שייווצרו" className="text-sm">
          <h4 className="font-medium text-ink">ניסויים שייווצרו</h4>
          <ul className="mt-1 space-y-0.5">
            {newSessions.map(({ group, session }) => (
              <li key={session.key}>
                <LtrText mono>{group.code ?? ''}</LtrText>
                {' · '}
                {session.localDate ? <LtrText>{formatDate(session.localDate)}</LtrText> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {importBlockedReason ? (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-md border border-danger-line bg-danger-soft px-3 py-2.5 text-sm text-danger-ink"
        >
          <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{importBlockedReason}</span>
        </p>
      ) : canDecide && run.status !== 'running' ? (
        <CheckboxField
          checked={confirmed}
          disabled={selection.recordings === 0}
          onChange={onConfirmedChange}
        >
          בדקתי את השיוך, ואני מאשר/ת את יצירת הנבדקים, הניסויים וההפניות המפורטים כאן.
        </CheckboxField>
      ) : null}

      {run.status === 'running' ? (
        <div className="space-y-1.5" aria-live="polite">
          <p className="text-sm text-ink-2">
            מייבא… נשלחו {formatNumber(run.sentRecordings)} מתוך {formatNumber(run.totalRecordings)}{' '}
            הקלטות.
          </p>
          <Meter
            percent={run.totalRecordings === 0 ? 0 : (run.sentRecordings / run.totalRecordings) * 100}
            label="התקדמות הייבוא"
          />
        </div>
      ) : null}
      {run.status === 'done' ? (
        <RunReport report={run.report} findRecording={(id) => recordingsById.get(id)} />
      ) : null}
    </div>
  );
}
