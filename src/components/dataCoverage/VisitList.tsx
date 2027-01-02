import { useState } from 'react';
import { useGazeImport } from '../../hooks/useGazeImport';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useCanEdit, useReviewerCode } from '../../hooks/useWorkspace';
import type { CoverageCell, CoverageUnit, IntegrityReason, IntegrityResolution, SpreadVisit, VisitStatus } from '../../models';
import { buildIntegrityDecisionChanges, integrityReasonsFor } from '../../services/integrityDecisions';
import { formatDateTime, formatNumber } from '../../utils/format';
import { INTEGRITY_REASON_LABELS, INTEGRITY_RESOLUTION_LABELS, VISIT_FINDING_LABELS, VISIT_STATUS_LABELS } from '../../utils/integrityLabels';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { SelectInput } from '../ui/SelectInput';
import { formatClipMs } from './cellFacts';

type VisitResolution = Extract<IntegrityResolution, `visit_${string}`>;

const TONES: Record<VisitStatus, BadgeTone> = { complete: 'success', partial: 'warning', missing: 'pending', excluded: 'neutral', unresolved: 'pending' };

/** החלטה על ביקור אחד. "מלא" ו"חלקי" אפשריים רק כשיש בהקלטה מדידה שנספרת. */
function VisitDecision({ cell, unit, visit, onDone }: { cell: CoverageCell; unit: CoverageUnit; visit: SpreadVisit; onDone: () => void }) {
  const reviewer = useReviewerCode();
  const { activeRun } = useGazeImport();
  const { save, failure, isBusy, reloadLatest } = useSaveAction();
  const [resolution, setResolution] = useState<VisitResolution | ''>('');
  const [reason, setReason] = useState<IntegrityReason | ''>('');
  const hasCounted = unit.sections.some((section) => section.isCounted);
  const choices: readonly VisitResolution[] = hasCounted ? ['visit_complete', 'visit_partial', 'visit_excluded'] : ['visit_excluded'];
  const submit = (next: IntegrityResolution, code: IntegrityReason | null) => {
    if (reviewer === null) return;
    const isExclusion = next === 'visit_excluded';
    void save(
      buildIntegrityDecisionChanges(
        [
          {
            findingType: 'visit_coverage',
            subjectSha256: visit.subjectSha256,
            evidenceSha256: isExclusion ? visit.intervalSha256 : visit.evidenceSha256,
            conditionId: cell.conditionId,
            recordingId: visit.recordingId,
            // החרגה של ביקור אינה תלויה בריצה; היקף המדידה נקבע מול המקטעים של הריצה.
            runId: isExclusion ? null : (activeRun?.id ?? null),
            baseRevision: visit.decisionRevision,
          },
        ],
        next,
        code,
        reviewer,
        new Date(),
      ),
      'נרשמה החלטה על ביקור בכפולה',
    ).then((outcome) => {
      if (outcome.ok) onDone();
    });
  };
  if (reviewer === null) return <p className="text-sm text-warning-ink">לחברות במחקר אין קוד חוקר/ת, ולכן אי אפשר לרשום החלטה.</p>;
  return (
    <div className="space-y-3 rounded-md bg-surface-sunken p-3">
      {hasCounted ? null : <p className="text-sm text-ink-2">אין בהקלטה מדידה שנספרת, ולכן אפשר רק להחריג את הביקור.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={`היקף המדידה של ביקור ${formatNumber(visit.number)}`}>
          {(control) => (
            <SelectInput
              {...control}
              value={resolution}
              options={[{ value: '' as const, label: 'יש לבחור' }, ...choices.map((value) => ({ value, label: INTEGRITY_RESOLUTION_LABELS[value] }))]}
              onChange={(value) => {
                setResolution(value);
                setReason('');
              }}
            />
          )}
        </Field>
        <Field label="הסיבה">
          {(control) => (
            <SelectInput
              {...control}
              disabled={resolution === ''}
              value={reason}
              options={[
                { value: '' as const, label: 'יש לבחור סיבה' },
                ...(resolution === '' ? [] : integrityReasonsFor(resolution)).map((value) => ({ value, label: INTEGRITY_REASON_LABELS[value] })),
              ]}
              onChange={setReason}
            />
          )}
        </Field>
      </div>
      <SaveFeedback
        failure={failure === 'duplicate' ? 'conflict' : failure}
        onReloadLatest={() => {
          reloadLatest(() => {
            setResolution('');
            setReason('');
          });
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="primary"
          disabled={resolution === '' || reason === '' || isBusy}
          onClick={() => {
            if (resolution !== '' && reason !== '') submit(resolution, reason);
          }}
        >
          רישום ההחלטה
        </Button>
        {visit.decision === null ? null : (
          <Button
            size="sm"
            disabled={isBusy}
            onClick={() => {
              submit('withdrawn', null);
            }}
          >
            ביטול ההחלטה הקודמת
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={onDone}>
          סגירה
        </Button>
      </div>
    </div>
  );
}

/** הביקורים של הכפולה בהקלטה אחת, כל אחד בנפרד. הזמנים הם זמני הווידאו. */
export function VisitList({ cell, unit, canDecide }: { cell: CoverageCell; unit: CoverageUnit; canDecide: boolean }) {
  const canEdit = useCanEdit();
  const [open, setOpen] = useState<string | null>(null);
  const visits = cell.visits.filter((visit) => visit.recordingId === unit.recording.id);
  if (visits.length === 0) return <p className="text-sm text-ink-2">לא סומנו זמני הצגה בציר הכפולות.</p>;
  return (
    <ul aria-label="ביקורים בכפולה" className="space-y-2">
      {visits.map((visit) => (
        <li key={visit.segmentId} className="space-y-2 border-s-2 border-line ps-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex flex-wrap items-center gap-2 text-sm text-ink">
              {`ביקור ${formatNumber(visit.number)}`}
              <LtrText className="text-ink-2 tabular-nums">{`${formatClipMs(visit.startMs)}–${formatClipMs(visit.endMs)}`}</LtrText>
              <Badge tone={TONES[visit.status]}>{VISIT_STATUS_LABELS[visit.status]}</Badge>
            </p>
            {canEdit && canDecide && open !== visit.segmentId ? (
              <Button
                size="sm"
                aria-label={`החלטה על ביקור ${formatNumber(visit.number)}`}
                onClick={() => {
                  setOpen(visit.segmentId);
                }}
              >
                החלטה
              </Button>
            ) : null}
          </div>
          {visit.decision === null ? null : (
            <p className="text-sm text-ink-2">
              {INTEGRITY_RESOLUTION_LABELS[visit.decision.resolution]}
              {visit.decision.reason === null ? '' : `: ${INTEGRITY_REASON_LABELS[visit.decision.reason]}`}. החליט/ה{' '}
              <LtrText mono>{visit.decision.decidedBy}</LtrText> ב-{formatDateTime(visit.decision.decidedAt)}.
            </p>
          )}
          {visit.findings.length === 0 ? null : (
            <ul className="list-disc space-y-0.5 ps-5 text-sm text-ink-2">
              {visit.findings.map((finding) => (
                <li key={finding}>{VISIT_FINDING_LABELS[finding]}</li>
              ))}
            </ul>
          )}
          {open === visit.segmentId ? (
            <VisitDecision
              cell={cell}
              unit={unit}
              visit={visit}
              onDone={() => {
                setOpen(null);
              }}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}
