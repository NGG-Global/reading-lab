import type {
  OnboardingDecisions,
  OnboardingParticipant,
  Session,
  SessionResolution,
} from '../../models';
import { cloudIdKey, setMapValue, toggleKey } from '../../services/pupilCloudSync';
import { formatDate, formatDuration, formatNumber, MISSING_VALUE } from '../../utils/format';
import {
  DISCOVERED_AVAILABILITY_LABELS,
  DISCOVERED_PROCESSING_LABELS,
  PARTICIPANT_RESOLUTION_LABELS,
  RECORDING_CLASSIFICATION_LABELS,
  SESSION_BLOCKED_REASON_LABELS,
  SESSION_RESOLUTION_LABELS,
} from '../../utils/labels';
import { Badge, type BadgeTone } from '../ui/Badge';
import { CheckboxField } from '../ui/CheckboxField';
import { LtrText } from '../ui/LtrText';
import { SelectInput } from '../ui/SelectInput';

const SESSION_TONES: Record<SessionResolution['kind'], BadgeTone> = {
  existing: 'success',
  create: 'accent',
  awaiting_approval: 'pending',
  choose: 'warning',
  pending_participant: 'neutral',
  blocked: 'danger',
};

const AUTOMATIC = '';

interface OnboardingSessionListProps {
  participants: readonly OnboardingParticipant[];
  /** המפגשים הפעילים של כל נבדק/ת, לבחירה ידנית. */
  sessionsByChild: ReadonlyMap<string, readonly Session[]>;
  decisions: OnboardingDecisions;
  onDecisionsChange: (next: OnboardingDecisions) => void;
  canDecide: boolean;
}

function sessionLabel(session: Session): string {
  const date =
    session.experimentDate === null ? 'ללא תאריך שמור' : formatDate(session.experimentDate);
  return `מפגש ${String(session.sequence)} · ${date}`;
}

/** הערה על הקלטות התאריך: צירוף לניסוי היחיד, תאריך שונה או סיבת חסימה. */
function resolutionNote(resolution: SessionResolution): string | null {
  if (resolution.kind === 'blocked') return SESSION_BLOCKED_REASON_LABELS[resolution.reason];
  if (resolution.kind !== 'existing') return null;
  if (resolution.storedDate === 'other') {
    return 'תאריך ההקלטות שונה מתאריך הניסוי השמור. כל ילד/ה משתתף/ת בניסוי אחד, ולכן הן יצורפו לאותו ניסוי ויסומנו כהקלטות מתאריך אחר.';
  }
  if (resolution.storedDate === 'none' && !resolution.manual) {
    return 'יצורפו לניסוי שתועד לנבדק/ת. תאריך הניסוי ייקבע לפי ההקלטה.';
  }
  return null;
}

/**
 * שלב "שיוך לניסוי": ההקלטות של כל נבדק/ת מקובצות לפי התאריך המקומי בירושלים,
 * ובכל תאריך – לפי סדר כרונולוגי. כל ילד/ה משתתף/ת בניסוי אחד: הקלטות מצורפות
 * אוטומטית לניסוי היחיד של הנבדק/ת, ותאריך שונה מתאריך הניסוי מסומן; ניסוי חדש
 * מוצע רק בתאריך ההקלטה המוקדמת ונוצר רק לאחר אישור; כמה מפגשים קודמים או תאריך לא
 * ידוע דורשים בחירה ידנית. הספר והשפה אינם נקבעים כאן: כל הקלטה ממתינה לסיווג ידני.
 */
export function OnboardingSessionList({
  participants,
  sessionsByChild,
  decisions,
  onDecisionsChange,
  canDecide,
}: OnboardingSessionListProps) {
  if (participants.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-line-strong px-4 py-6 text-center text-sm text-ink-2">
        אין הקלטות שממתינות לשיוך.
      </p>
    );
  }

  return (
    <ul className="space-y-3">
      {participants.map((group) => {
        const childId = group.resolution.kind === 'existing' ? group.resolution.childId : null;
        const childSessions = childId === null ? [] : (sessionsByChild.get(childId) ?? []);
        return (
          <li key={group.key} className="rounded-md border border-line bg-surface">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3 py-2">
              {group.code === null ? (
                <span className="text-sm text-ink-2">ללא קוד נבדק/ת תקין</span>
              ) : (
                <LtrText mono className="text-sm font-semibold text-ink">
                  {group.code}
                </LtrText>
              )}
              <span className="text-xs text-ink-2">
                {PARTICIPANT_RESOLUTION_LABELS[group.resolution.kind]}
              </span>
            </div>
            <ul className="divide-y divide-line">
              {group.sessions.map((session) => {
                const choice = decisions.sessionChoices.get(session.key) ?? AUTOMATIC;
                const options = [
                  {
                    value: AUTOMATIC,
                    label:
                      session.existingOnDate.length === 1 || childSessions.length === 1
                        ? 'הניסוי של הנבדק/ת (אוטומטי)'
                        : 'ללא בחירה ידנית',
                  },
                  ...childSessions.map((entry) => ({ value: entry.id, label: sessionLabel(entry) })),
                ];
                const selectable = session.recordings.filter((entry) => entry.ready);
                const note = resolutionNote(session.resolution);
                return (
                  <li key={session.key} className="space-y-2 px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="text-sm font-medium text-ink">
                        {session.localDate === null ? (
                          'תאריך לא ידוע'
                        ) : (
                          <LtrText>{formatDate(session.localDate)}</LtrText>
                        )}
                      </span>
                      <Badge tone={SESSION_TONES[session.resolution.kind]}>
                        {SESSION_RESOLUTION_LABELS[session.resolution.kind]}
                      </Badge>
                      {session.resolution.kind === 'existing' &&
                      session.resolution.storedDate === 'other' ? (
                        <Badge tone="warning">תאריך שונה מתאריך הניסוי</Badge>
                      ) : null}
                      {session.existingOnDate.length > 1 ? (
                        <span className="text-xs text-ink-2">
                          {formatNumber(session.existingOnDate.length)} מפגשים בתאריך זה
                        </span>
                      ) : null}
                    </div>
                    {note === null ? null : <p className="text-xs text-ink-2">{note}</p>}

                    {canDecide ? (
                      <div className="grid gap-x-6 gap-y-1 md:grid-cols-2">
                        {(session.resolution.kind === 'awaiting_approval' ||
                          session.resolution.kind === 'create') &&
                        session.localDate !== null ? (
                          <CheckboxField
                            checked={session.resolution.kind === 'create'}
                            onChange={(checked) => {
                              onDecisionsChange({
                                ...decisions,
                                approvedSessions: toggleKey(
                                  decisions.approvedSessions,
                                  session.key,
                                  checked,
                                ),
                              });
                            }}
                            hint="ניסוי שהתקיים, בתאריך ההקלטה. מידת ההשתתפות, הגיל, החוקר/ת וסדר הספרים יישארו לא ידועים."
                          >
                            אישור יצירת הניסוי ב-<LtrText>{formatDate(session.localDate)}</LtrText>
                          </CheckboxField>
                        ) : null}
                        {childId !== null && childSessions.length > 0 ? (
                          <label className="block text-sm">
                            <span className="mb-1 block text-xs text-ink-2">בחירה ידנית של ניסוי קיים</span>
                            <SelectInput
                              value={choice}
                              options={options}
                              onChange={(value) => {
                                onDecisionsChange({
                                  ...decisions,
                                  sessionChoices: setMapValue(
                                    decisions.sessionChoices,
                                    session.key,
                                    value === AUTOMATIC ? null : value,
                                  ),
                                });
                              }}
                            />
                          </label>
                        ) : null}
                      </div>
                    ) : null}

                    <ol className="space-y-1">
                      {session.recordings.map((entry, index) => {
                        const { recording } = entry;
                        const key = cloudIdKey(recording.cloudId);
                        const details = (
                          <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                            <span>הקלטה {formatNumber(index + 1)}</span>
                            <span className="text-ink-2">
                              שעה:{' '}
                              {recording.localTime === null ? (
                                MISSING_VALUE
                              ) : (
                                <LtrText>{recording.localTime.slice(0, 5)}</LtrText>
                              )}
                            </span>
                            <span className="text-ink-2">
                              משך:{' '}
                              {recording.durationSeconds === null ? (
                                MISSING_VALUE
                              ) : (
                                <LtrText>{formatDuration(recording.durationSeconds)}</LtrText>
                              )}
                            </span>
                            {recording.processing ? (
                              <span className="text-ink-2">
                                עיבוד: {DISCOVERED_PROCESSING_LABELS[recording.processing]}
                              </span>
                            ) : null}
                            {recording.availability && recording.availability !== 'available' ? (
                              <Badge tone="warning">
                                {DISCOVERED_AVAILABILITY_LABELS[recording.availability]}
                              </Badge>
                            ) : null}
                            <Badge tone="pending">{RECORDING_CLASSIFICATION_LABELS.awaiting}</Badge>
                            {entry.manual ? <Badge tone="info">שיוך ידני</Badge> : null}
                          </span>
                        );
                        return (
                          <li key={key}>
                            {canDecide ? (
                              <CheckboxField
                                checked={entry.selected}
                                disabled={!entry.ready}
                                onChange={(checked) => {
                                  onDecisionsChange({
                                    ...decisions,
                                    selected: toggleKey(decisions.selected, key, checked),
                                  });
                                }}
                              >
                                {details}
                              </CheckboxField>
                            ) : (
                              <div className="py-1.5 text-sm">{details}</div>
                            )}
                          </li>
                        );
                      })}
                    </ol>
                    {canDecide && selectable.length === 0 ? (
                      <p className="text-xs text-ink-2">
                        ההקלטות ניתנות לבחירה לאחר שהנבדק/ת והניסוי נקבעו.
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}
