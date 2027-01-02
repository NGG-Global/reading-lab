import { useState } from 'react';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useReviewerCode } from '../../hooks/useWorkspace';
import type { IntegrityFinding, IntegrityReason, IntegrityResolution } from '../../models';
import { buildIntegrityDecisionChanges, integrityReasonsFor } from '../../services/integrityDecisions';
import { INTEGRITY_REASON_LABELS } from '../../utils/integrityLabels';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { SelectInput } from '../ui/SelectInput';

/** רישום החלטה מנומקת שהמדידה נשארת כפי שהיא, או ביטול החלטה כזאת. המדידה עצמה אינה משתנה. */
export function FindingDecision({
  finding,
  resolvable,
  onDone,
}: {
  finding: IntegrityFinding;
  resolvable: NonNullable<IntegrityFinding['resolvable']>;
  onDone: () => void;
}) {
  const reviewer = useReviewerCode();
  const { save, failure, isBusy, reloadLatest } = useSaveAction();
  const [reason, setReason] = useState<IntegrityReason | ''>('');
  const submit = (resolution: IntegrityResolution, code: IntegrityReason | null) => {
    if (reviewer === null) return;
    const { findingType, subjectSha256, evidenceSha256, runId, revision } = resolvable;
    void save(
      buildIntegrityDecisionChanges(
        [{ findingType, subjectSha256, evidenceSha256, conditionId: finding.conditionId, recordingId: finding.recordingId, runId, baseRevision: revision }],
        resolution,
        code,
        reviewer,
        new Date(),
      ),
      resolution === 'withdrawn' ? 'בוטלה החלטה על ממצא תקינות' : 'נרשמה החלטה על ממצא תקינות',
    ).then((outcome) => {
      if (outcome.ok) onDone();
    });
  };
  if (reviewer === null) return <p className="text-sm text-warning-ink">לחברות במחקר אין קוד חוקר/ת, ולכן אי אפשר לרשום החלטה.</p>;
  return (
    <div className="space-y-3">
      {resolvable.decision !== null ? (
        <Button
          disabled={isBusy}
          onClick={() => {
            submit('withdrawn', null);
          }}
        >
          ביטול ההחלטה ופתיחת הממצא מחדש
        </Button>
      ) : (
        <>
          <p className="text-sm text-ink-2">
            הרישום אינו משנה את המדידה: היא ממשיכה להיספר, והממצא מסומן כמוכרע. אם הנתונים ישתנו, הממצא ייפתח שוב.
          </p>
          <Field label="מדוע המדידה נשארת כפי שהיא" className="max-w-sm">
            {(control) => (
              <SelectInput
                {...control}
                value={reason}
                options={[
                  { value: '' as const, label: 'יש לבחור סיבה' },
                  ...integrityReasonsFor('keep').map((value) => ({ value, label: INTEGRITY_REASON_LABELS[value] })),
                ]}
                onChange={setReason}
              />
            )}
          </Field>
          <Button
            variant="primary"
            disabled={reason === '' || isBusy}
            onClick={() => {
              if (reason !== '') submit('keep', reason);
            }}
          >
            רישום: המדידה נשארת
          </Button>
        </>
      )}
      <SaveFeedback
        // אותה גרסה כבר נרשמה: מישהו החליט בינתיים.
        failure={failure === 'duplicate' ? 'conflict' : failure}
        onReloadLatest={() => {
          reloadLatest(onDone);
        }}
      />
    </div>
  );
}
