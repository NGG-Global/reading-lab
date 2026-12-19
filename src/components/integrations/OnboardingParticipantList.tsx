import type {
  ChildParticipant,
  OnboardingDecisions,
  OnboardingParticipant,
  ParticipantResolution,
} from '../../models';
import { setMapValue, toggleKey } from '../../services/pupilCloudSync';
import { formatNumber } from '../../utils/format';
import {
  DISCOVERY_ISSUE_LABELS,
  PARTICIPANT_RESOLUTION_LABELS,
  SIMILAR_CODE_REASON_LABELS,
} from '../../utils/labels';
import { Badge, type BadgeTone } from '../ui/Badge';
import { CheckboxField } from '../ui/CheckboxField';
import { LtrText } from '../ui/LtrText';
import { SelectInput } from '../ui/SelectInput';

const RESOLUTION_TONES: Record<ParticipantResolution['kind'], BadgeTone> = {
  existing: 'success',
  create: 'accent',
  awaiting_approval: 'pending',
  needs_review: 'warning',
  unresolved: 'danger',
  blocked: 'danger',
};

const NO_ASSIGNMENT = '';

interface OnboardingParticipantListProps {
  participants: readonly OnboardingParticipant[];
  /** הנבדקים הפעילים במחקר, לשיוך ידני. */
  knownChildren: readonly ChildParticipant[];
  decisions: OnboardingDecisions;
  onDecisionsChange: (next: OnboardingDecisions) => void;
  canDecide: boolean;
}

/**
 * שלב "זיהוי נבדקים": קבוצה לכל קוד שנמצא בשם ה-Wearer. שיוך לנבדק/ת קיים/ת נעשה
 * רק בהתאמה מדויקת; יצירת נבדק/ת, אישור קוד שסומן לבדיקה ושיוך ידני – בהחלטה
 * מפורשת בלבד.
 */
export function OnboardingParticipantList({
  participants,
  knownChildren,
  decisions,
  onDecisionsChange,
  canDecide,
}: OnboardingParticipantListProps) {
  if (participants.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-line-strong px-4 py-6 text-center text-sm text-ink-2">
        אין הקלטות שממתינות לשיוך.
      </p>
    );
  }
  const childOptions = [
    { value: NO_ASSIGNMENT, label: 'ללא שיוך ידני' },
    ...knownChildren.map((child) => ({ value: child.id, label: child.code })),
  ];

  return (
    <ul className="space-y-2">
      {participants.map((group) => {
        const recordingCount = group.sessions.reduce(
          (sum, session) => sum + session.recordings.length,
          0,
        );
        const issues = [
          ...new Set(
            group.sessions.flatMap((session) =>
              session.recordings.flatMap((entry) => entry.recording.issues),
            ),
          ),
        ];
        const assigned = decisions.assignments.get(group.key) ?? NO_ASSIGNMENT;
        const offerAssignment = group.match.kind !== 'existing' || group.reviewRequired;
        const reviewConfirmed = decisions.confirmedGroups.has(group.key);
        return (
          <li key={group.key} className="rounded-md border border-line bg-surface px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span className="text-sm">
                {group.code === null ? (
                  <span className="text-ink-2">ללא קוד נבדק/ת תקין</span>
                ) : (
                  <LtrText mono className="font-semibold text-ink">
                    {group.code}
                  </LtrText>
                )}
              </span>
              <Badge tone={RESOLUTION_TONES[group.resolution.kind]}>
                {PARTICIPANT_RESOLUTION_LABELS[group.resolution.kind]}
              </Badge>
              {group.resolution.kind === 'existing' && group.resolution.manual ? (
                <span className="text-xs text-ink-2">
                  שיוך ידני ל-<LtrText mono>{group.resolution.code}</LtrText>
                </span>
              ) : null}
              <span className="text-xs text-ink-2">
                {formatNumber(recordingCount)} הקלטות · {formatNumber(group.sessions.length)}{' '}
                תאריכים
              </span>
              {group.wearerCount > 1 ? (
                <Badge tone="warning">{formatNumber(group.wearerCount)} Wearers עם קוד זה</Badge>
              ) : null}
            </div>

            {group.similarCodes.length > 0 ? (
              <p className="mt-1.5 text-xs leading-relaxed text-ink-2">
                קודים דומים במחקר:{' '}
                {group.similarCodes.map((code, index) => (
                  <span key={code}>
                    {index > 0 ? ', ' : ''}
                    <LtrText mono>{code}</LtrText>
                  </span>
                ))}{' '}
                ({group.similarReasons.map((reason) => SIMILAR_CODE_REASON_LABELS[reason]).join('; ')}).
                השיוך אינו נעשה אוטומטית.
              </p>
            ) : null}
            {issues.length > 0 ? (
              <p className="mt-1 text-xs leading-relaxed text-ink-2">
                {issues.map((issue) => DISCOVERY_ISSUE_LABELS[issue]).join(' · ')}
              </p>
            ) : null}

            {canDecide ? (
              <div className="mt-2 grid gap-x-6 gap-y-1 md:grid-cols-2">
                {group.reviewRequired && assigned === NO_ASSIGNMENT ? (
                  <CheckboxField
                    checked={reviewConfirmed}
                    onChange={(checked) => {
                      onDecisionsChange({
                        ...decisions,
                        confirmedGroups: toggleKey(decisions.confirmedGroups, group.key, checked),
                      });
                    }}
                    hint="יש לוודא שאין כאן כפילות של נבדק/ת או טעות בקוד."
                  >
                    בדקתי: הקוד <LtrText mono>{group.code ?? ''}</LtrText> נכון
                  </CheckboxField>
                ) : null}
                {group.match.kind === 'new' && assigned === NO_ASSIGNMENT ? (
                  <CheckboxField
                    checked={decisions.approvedParticipants.has(group.match.code)}
                    disabled={group.reviewRequired && !reviewConfirmed}
                    onChange={(checked) => {
                      if (group.match.kind !== 'new') return;
                      onDecisionsChange({
                        ...decisions,
                        approvedParticipants: toggleKey(
                          decisions.approvedParticipants,
                          group.match.code,
                          checked,
                        ),
                      });
                    }}
                    hint="ייווצר/תיווצר עם קוד בלבד. מין, גיל, שאלונים ושאר הפרטים יישארו לא ידועים."
                  >
                    אישור יצירת נבדק/ת בקוד <LtrText mono>{group.match.code}</LtrText>
                  </CheckboxField>
                ) : null}
                {offerAssignment ? (
                  <label className="block text-sm">
                    <span className="mb-1 block text-xs text-ink-2">שיוך ידני לנבדק/ת קיים/ת</span>
                    <SelectInput
                      value={assigned}
                      options={childOptions}
                      onChange={(value) => {
                        onDecisionsChange({
                          ...decisions,
                          assignments: setMapValue(
                            decisions.assignments,
                            group.key,
                            value === NO_ASSIGNMENT ? null : value,
                          ),
                        });
                      }}
                    />
                  </label>
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
