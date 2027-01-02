import { useGazeImport } from '../../hooks/useGazeImport';
import type { GazeAnalysisState } from '../../hooks/useGazeAnalysis';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import { useCanEdit, useReviewerCode } from '../../hooks/useWorkspace';
import type { BlockedExport, IntegrityFinding, StudyDataset } from '../../models';
import { recordingKeyFor } from '../../services/analysisExports';
import { buildWithdrawal } from '../../services/analysisRuns';
import { recordingOfFinding } from '../../services/dataIntegrity';
import { ISSUE_SEVERITY_LABELS } from '../../utils/coverageLabels';
import { formatDateTime, formatNumber } from '../../utils/format';
import { INTEGRITY_REASON_LABELS, INTEGRITY_RESOLUTION_LABELS, INTEGRITY_TEXT } from '../../utils/integrityLabels';
import { formatSeconds } from '../dataCoverage/cellFacts';
import { SEVERITY_TONES } from '../dataCoverage/coverageStyle';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { LtrText } from '../ui/LtrText';
import { Modal } from '../ui/Modal';
import { findingPlace } from './findingPlace';
import { FindingDecision } from './FindingDecision';

const HEADING = 'text-[0.9375rem] font-semibold text-ink';
const SECTION = 'space-y-3 border-t border-line pt-5';

interface FindingDialogProps {
  dataset: StudyDataset;
  finding: IntegrityFinding;
  gaze: GazeAnalysisState;
  blocked: readonly BlockedExport[];
  hasRecords: boolean;
  /** התווית והפעולה של המעבר אל הרשומה. */
  target: { label: string; open: () => void };
  onClose: () => void;
}

/** ממצא אחד: מה נמצא, מה ההשלכה, והדרכים לפתור אותו. דבר אינו נפתר בלי פעולה מפורשת. */
export function FindingDialog({ dataset, finding, gaze, blocked, hasRecords, target, onClose }: FindingDialogProps) {
  const canEdit = useCanEdit();
  const reviewer = useReviewerCode();
  const { versions } = useStudyData();
  const { hasRunChanges } = useGazeImport();
  const { save, failure, isBusy } = useSaveAction();
  const text = INTEGRITY_TEXT[finding.type];
  const recording = recordingOfFinding(dataset, finding);
  const files = blocked.filter((entry) => entry.findingKeys.includes(finding.key)).map((entry) => entry.filename);
  const decision = finding.resolvable?.decision ?? null;
  const approvals = (gaze.saved ?? []).filter((entry) => entry.countable !== null && finding.sectionSha256s.includes(entry.review.sectionSha256));
  return (
    <Modal title={text.title} description={findingPlace(finding, dataset.stories)} onClose={onClose}>
      <div className="space-y-5">
        <div className="space-y-2 text-sm text-ink">
          <p className="flex flex-wrap items-center gap-2">
            <Badge tone={SEVERITY_TONES[finding.severity]}>{ISSUE_SEVERITY_LABELS[finding.severity]}</Badge>
            {finding.state === 'resolved' ? <Badge tone="success">הוכרע</Badge> : null}
            {recording === null ? null : <LtrText mono>{recordingKeyFor(dataset, recording) ?? 'הקלטה שטרם סווגה'}</LtrText>}
          </p>
          <p>{text.consequence}</p>
          <p className="text-ink-2">{text.action}</p>
          {files.length === 0 ? null : (
            <div className="rounded-md border border-danger-line bg-danger-soft px-3 py-2.5 text-danger-ink">
              <p>עד להכרעה אי אפשר לייצא את הקבצים האלה. קובץ H3 אינו מושפע.</p>
              <ul className="mt-1 list-disc ps-5">
                {files.map((name) => (
                  <li key={name}>
                    <LtrText mono>{name}</LtrText>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {decision === null ? null : (
            <p>
              {INTEGRITY_RESOLUTION_LABELS[decision.resolution]}
              {decision.reason === null ? '' : `: ${INTEGRITY_REASON_LABELS[decision.reason]}`}. החליט/ה <LtrText mono>{decision.decidedBy}</LtrText> ב-
              {formatDateTime(decision.decidedAt)} (גרסה {formatNumber(decision.revision)}).
            </p>
          )}
        </div>

        <section aria-labelledby="finding-source" className={SECTION}>
          <h3 id="finding-source" className={HEADING}>
            תיקון במקור
          </h3>
          <Button onClick={target.open}>{target.label}</Button>
          {!canEdit || reviewer === null || approvals.length === 0 ? null : (
            <div className="space-y-2">
              <p className="text-sm text-ink-2">ביטול אישור מוציא את המקטע מהחישוב ונשמר בהיסטוריה. הקבצים וההחלטה הקודמת אינם נמחקים.</p>
              <ul className="divide-y divide-line border-y border-line">
                {approvals.map(({ review }, index) => (
                  <li key={review.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span className="text-ink">
                      {`מקטע ${formatNumber(index + 1)}: ${formatSeconds(review.totals.print.ms)} על טקסט, ${formatSeconds(review.totals.illustration.ms)} על איור`}
                    </span>
                    <Button
                      size="sm"
                      disabled={isBusy || hasRunChanges}
                      aria-label={`ביטול האישור של מקטע ${formatNumber(index + 1)}`}
                      onClick={() => {
                        void save(buildWithdrawal(review, versions, { researcherCode: reviewer, now: new Date() }), 'ביטול אישור שמור של מקטע').then((outcome) => {
                          if (outcome.ok) onClose();
                        });
                      }}
                    >
                      ביטול האישור
                    </Button>
                  </li>
                ))}
              </ul>
              {hasRunChanges ? <p className="text-sm text-warning-ink">יש בריצה שינויים שלא נשמרו. יש לשמור או לבטל אותם לפני ביטול אישור.</p> : null}
              <SaveFeedback failure={failure} />
            </div>
          )}
        </section>

        {finding.resolvable === null ? null : (
          <section aria-labelledby="finding-decision" className={SECTION}>
            <h3 id="finding-decision" className={HEADING}>
              החלטה מנומקת
            </h3>
            {!hasRecords ? (
              <p className="text-sm text-ink-2">רישום ההחלטות טרם הוקם במסד הנתונים (מיגרציה 0021).</p>
            ) : !canEdit ? (
              <p className="text-sm text-ink-2">רישום החלטה זמין לחוקרים ולמנהלי המחקר.</p>
            ) : (
              <FindingDecision finding={finding} resolvable={finding.resolvable} onDone={onClose} />
            )}
          </section>
        )}
      </div>
    </Modal>
  );
}
