import { CloudDownload, FlaskConical, ListChecks, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  OnboardingDecisions,
  OnboardingPlan,
  RecordingDiscovery,
  Session,
  StudyDataset,
} from '../../models';
import { excludeArchived } from '../../services/archive';
import { listChildren } from '../../services/participants';
import { listCandidates, selectAllSafe } from '../../services/pupilCloudSync';
import type { SyncRunState } from '../../services/recordingSyncRun';
import { cn } from '../../utils/cn';
import { codeCollator } from '../../utils/collation';
import { formatDate, formatDateTime, formatNumber, MISSING_VALUE } from '../../utils/format';
import {
  DISCOVERY_ISSUE_LABELS,
  DISCOVERY_STOP_LABELS,
  ONBOARDING_RECORDING_STATE_LABELS,
} from '../../utils/labels';
import { Button } from '../ui/Button';
import { LtrText } from '../ui/LtrText';
import { Modal } from '../ui/Modal';
import { IntegrationCounters } from './IntegrationCounters';
import { OnboardingImportSummary } from './OnboardingImportSummary';
import { OnboardingParticipantList } from './OnboardingParticipantList';
import { OnboardingSessionList } from './OnboardingSessionList';

const STEPS = ['גילוי הקלטות', 'זיהוי נבדקים', 'שיוך לניסוי', 'אישור וייבוא'] as const;

interface SyncPreviewDialogProps {
  discovery: RecordingDiscovery;
  plan: OnboardingPlan;
  dataset: StudyDataset;
  decisions: OnboardingDecisions;
  onDecisionsChange: (next: OnboardingDecisions) => void;
  /** החלטות ושמירה – לחוקרים ולמנהלי מחקר בלבד. */
  canDecide: boolean;
  /** הנתונים סינתטיים (מצב הדגמה). */
  isSimulated: boolean;
  /** הסבר מדוע הייבוא חסום, או `null`. */
  importBlockedReason: string | null;
  /** הקלטות במחקר שממתינות לסיווג ספר. */
  unclassifiedCount: number;
  run: SyncRunState;
  onImport: () => void;
  onRediscover: () => void;
  onClose: () => void;
}

/**
 * אשף הסנכרון והקליטה הראשונית: גילוי הקלטות, זיהוי נבדקים, שיוך לניסוי, ואישור
 * וייבוא. האשף מציע בלבד; דבר אינו נשמר לפני אישור מפורש בשלב האחרון. סיווג הספר
 * והשפה אינו חלק מהאשף: כל הקלטה מיובאת ללא תנאי וממתינה לסיווג ידני.
 */
export function SyncPreviewDialog({
  discovery,
  plan,
  dataset,
  decisions,
  onDecisionsChange,
  canDecide,
  isSimulated,
  importBlockedReason,
  unclassifiedCount,
  run,
  onImport,
  onRediscover,
  onClose,
}: SyncPreviewDialogProps) {
  const [step, setStep] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const isRunning = run.status === 'running';

  const { knownChildren, sessionsByChild } = useMemo(() => {
    const active = excludeArchived(dataset);
    const sessions = new Map<string, Session[]>();
    for (const session of active.sessions) {
      sessions.set(session.childId, [...(sessions.get(session.childId) ?? []), session]);
    }
    for (const list of sessions.values()) list.sort((a, b) => a.sequence - b.sequence);
    return {
      knownChildren: listChildren(active.participants).sort((a, b) =>
        codeCollator.compare(a.code, b.code),
      ),
      sessionsByChild: sessions,
    };
  }, [dataset]);

  const candidates = listCandidates(plan);
  const safeCount = candidates.filter((entry) => entry.safe).length;
  const { counters, selection } = plan;

  // כל שינוי בהחלטות מבטל את האישור: האישור חל על מה שמוצג ברגע האישור בלבד.
  const change = (next: OnboardingDecisions) => {
    setConfirmed(false);
    onDecisionsChange(next);
  };

  const canImport =
    canDecide && confirmed && selection.recordings > 0 && importBlockedReason === null && !isRunning;

  return (
    <Modal
      variant="panel"
      title="סנכרון הקלטות מ-Pupil Cloud"
      description={
        canDecide
          ? 'ארבעה שלבים: גילוי, זיהוי נבדקים, שיוך לניסוי, ואישור וייבוא. דבר אינו נשמר לפני האישור.'
          : 'תצוגה לקריאה בלבד: התפקיד שלך במחקר אינו מתיר שיוך הקלטות.'
      }
      onClose={() => {
        if (!isRunning) onClose();
      }}
      closeLabel="סגירת אשף הסנכרון"
      footer={
        <>
          <p className="me-auto text-sm text-ink-2" role="status">
            נבחרו {formatNumber(selection.recordings)} הקלטות · {formatNumber(selection.participants)}{' '}
            נבדקים חדשים · {formatNumber(selection.sessions)} ניסויים חדשים
          </p>
          <Button
            disabled={step === 0 || isRunning}
            onClick={() => {
              setStep((value) => Math.max(0, value - 1));
            }}
          >
            הקודם
          </Button>
          {step < STEPS.length - 1 ? (
            <Button
              variant="primary"
              onClick={() => {
                setStep((value) => Math.min(STEPS.length - 1, value + 1));
              }}
            >
              הבא
            </Button>
          ) : canDecide ? (
            <Button
              variant="primary"
              icon={<CloudDownload size={16} aria-hidden="true" />}
              disabled={!canImport}
              aria-busy={isRunning}
              onClick={() => {
                setConfirmed(false);
                onImport();
              }}
            >
              ייבוא {formatNumber(selection.recordings)} הקלטות
            </Button>
          ) : null}
        </>
      }
    >
      <div className="space-y-5">
        {isSimulated ? (
          <p className="flex items-start gap-2 rounded-md border border-warning-line bg-warning-soft px-3 py-2 text-sm text-warning-ink">
            <FlaskConical size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              מצב הדגמה: הרשימה סינתטית ונבנתה מנתוני ההדגמה. לא בוצעה פנייה ל-Pupil Cloud.
            </span>
          </p>
        ) : null}

        <nav aria-label="שלבי האשף">
          <ol className="grid grid-cols-2 gap-1.5 md:grid-cols-4">
            {STEPS.map((label, index) => (
              <li key={label}>
                <button
                  type="button"
                  disabled={isRunning}
                  aria-current={index === step ? 'step' : undefined}
                  onClick={() => {
                    setStep(index);
                  }}
                  className={cn(
                    'flex min-h-11 w-full items-center gap-2 rounded-md border px-3 py-2 text-start text-sm',
                    index === step
                      ? 'border-accent bg-accent-soft font-medium text-ink'
                      : 'border-line bg-surface text-ink-2 hover:bg-surface-hover',
                  )}
                >
                  <span
                    className={cn(
                      'flex size-6 shrink-0 items-center justify-center rounded-full border text-xs',
                      index === step ? 'border-accent text-ink' : 'border-line-strong',
                    )}
                    aria-hidden="true"
                  >
                    {index + 1}
                  </span>
                  <span>
                    <span className="sr-only">שלב {index + 1}: </span>
                    {label}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <IntegrationCounters
          label="סיכום הקליטה"
          items={[
            { label: 'הקלטות בפרויקט', value: counters.projectRecordings },
            { label: 'נבדקים ייחודיים שזוהו', value: counters.uniqueParticipants },
            { label: 'נבדקים חדשים', value: counters.newParticipants },
            { label: 'נבדקים קיימים', value: counters.existingParticipants },
            { label: 'ניסויים מוצעים', value: counters.proposedSessions },
            { label: 'הקלטות ללא שיוך', value: counters.unassignedRecordings },
            { label: 'הקלטות הממתינות לסיווג', value: unclassifiedCount },
            { label: 'כפילויות אפשריות', value: counters.possibleDuplicates },
          ]}
        />

        {canDecide && step > 0 && step < 3 ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              icon={<ListChecks size={15} aria-hidden="true" />}
              disabled={safeCount === 0 || isRunning}
              onClick={() => {
                change(selectAllSafe(plan, decisions));
              }}
            >
              בחירת כל ההתאמות הבטוחות ({formatNumber(safeCount)})
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={decisions.selected.size === 0 || isRunning}
              onClick={() => {
                change({ ...decisions, selected: new Set() });
              }}
            >
              ניקוי בחירת ההקלטות
            </Button>
            <p className="text-xs text-ink-2">
              התאמה בטוחה: קוד זהה תו לתו, ללא קוד דומה וללא כמה Wearers, ותאריך ידוע – הניסוי
              היחיד של הנבדק/ת באותו תאריך או ללא תאריך שמור, או ניסוי חדש בתאריך ההקלטה המוקדמת.
              הבחירה כוללת את אישור יצירת הנבדקים והניסויים החדשים שלה, וניתן לבטל כל פריט.
            </p>
          </div>
        ) : null}

        <section aria-labelledby="sync-step-heading" className="space-y-3">
          <h3 id="sync-step-heading" className="text-[0.9375rem] font-semibold text-ink">
            {STEPS[step]}
          </h3>
          {step === 0 ? (
            <div className="space-y-3 text-sm">
              {discovery.complete ? (
                <p className="text-ink">
                  נבדקו כל {formatNumber(discovery.projectRecordingCount)} ההקלטות בפרויקט (
                  <LtrText>{formatDateTime(discovery.discoveredAt)}</LtrText>).
                </p>
              ) : (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-warning-line bg-warning-soft px-3 py-2 text-warning-ink"
                >
                  <span>
                    הגילוי חלקי: נבדקו{' '}
                    {formatNumber(
                      discovery.recordings.filter((entry) => entry.retrieval !== 'not_attempted')
                        .length,
                    )}{' '}
                    מתוך {formatNumber(discovery.projectRecordingCount)} הקלטות.{' '}
                    {discovery.stopReason ? DISCOVERY_STOP_LABELS[discovery.stopReason] : ''}
                    {discovery.retryAfterSeconds !== null
                      ? ` אפשר לנסות שוב בעוד ${formatNumber(discovery.retryAfterSeconds)} שניות.`
                      : ''}
                  </span>
                  <Button
                    size="sm"
                    icon={<RefreshCw size={15} aria-hidden="true" />}
                    disabled={isRunning}
                    onClick={onRediscover}
                  >
                    חיפוש מחדש
                  </Button>
                </div>
              )}
              <IntegrationCounters
                label="תוצאת הגילוי"
                items={[
                  { label: 'הקלטות חדשות', value: counters.newRecordings },
                  { label: 'הקלטות שכבר סונכרנו', value: counters.syncedRecordings },
                  { label: 'הקלטות הדורשות בירור', value: counters.needsClarification },
                  { label: 'שגיאות בשליפה', value: counters.retrievalErrors },
                ]}
              />
              {plan.others.length > 0 ? (
                <details className="rounded-md border border-line">
                  <summary className="min-h-10 cursor-pointer px-3 py-2 text-sm text-ink-2 hover:bg-surface-hover">
                    הקלטות שאינן לייבוא ({formatNumber(plan.others.length)})
                  </summary>
                  <ul className="divide-y divide-line border-t border-line">
                    {plan.others.map((entry) => (
                      <li
                        key={entry.recording.cloudId}
                        className="flex flex-wrap gap-x-3 gap-y-0.5 px-3 py-2 text-sm"
                      >
                        <span className="text-ink">
                          {entry.recording.participantCode === null ? (
                            'ללא קוד'
                          ) : (
                            <LtrText mono>{entry.recording.participantCode}</LtrText>
                          )}
                        </span>
                        <span className="text-ink-2">
                          {entry.recording.localDate ? (
                            <LtrText>{formatDate(entry.recording.localDate)}</LtrText>
                          ) : (
                            MISSING_VALUE
                          )}
                        </span>
                        <span className="text-ink-2">
                          {ONBOARDING_RECORDING_STATE_LABELS[entry.state]}
                        </span>
                        {entry.recording.issues.length > 0 ? (
                          <span className="text-ink-2">
                            {entry.recording.issues
                              .map((issue) => DISCOVERY_ISSUE_LABELS[issue])
                              .join(' · ')}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
              <p className="text-xs leading-relaxed text-ink-2">
                קוד הנבדק/ת נלקח משם ה-Wearer בלבד, תו לתו. תבניות, תוויות ושמות הקלטה אינם
                נדרשים, וההקלטות אינן מסווגות לספר או לשפה – הסיווג נעשה ידנית בעמוד ההקלטות.
              </p>
            </div>
          ) : step === 1 ? (
            <OnboardingParticipantList
              participants={plan.participants}
              knownChildren={knownChildren}
              decisions={decisions}
              onDecisionsChange={change}
              canDecide={canDecide && !isRunning}
            />
          ) : step === 2 ? (
            <OnboardingSessionList
              participants={plan.participants}
              sessionsByChild={sessionsByChild}
              decisions={decisions}
              onDecisionsChange={change}
              canDecide={canDecide && !isRunning}
            />
          ) : (
            <OnboardingImportSummary
              plan={plan}
              isSimulated={isSimulated}
              importBlockedReason={importBlockedReason}
              run={run}
              confirmed={confirmed}
              onConfirmedChange={setConfirmed}
              canDecide={canDecide}
            />
          )}
        </section>
      </div>
    </Modal>
  );
}
