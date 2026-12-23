import { Crosshair, Eye } from 'lucide-react';
import { useState } from 'react';
import { useGazeImport } from '../../hooks/useGazeImport';
import { useCapabilities } from '../../hooks/useWorkspace';
import type { StudyDataset } from '../../models';
import type { GazeAnalysis, PupilGroupReport } from '../../services/gazeImport';
import { applicableVerification, resolveLocalSetup, verificationSubjectOf } from '../../services/localMeasurement';
import { formatDateTime } from '../../utils/format';
import { LOCAL_AOI_BLOCKER_LABELS } from '../../utils/labels';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { CoordinateVerificationDialog } from './CoordinateVerificationDialog';
import { FixationInspectionDialog } from './FixationInspectionDialog';

/** מצב אימות הקואורדינטות של תיקיית העשרה, והכניסה לתצוגת הקיבועים ולאימות. */
export function CoordinateStatus({
  dataset,
  analysis,
  report,
  folder,
}: {
  dataset: StudyDataset;
  analysis: GazeAnalysis;
  report: PupilGroupReport;
  folder: string;
}) {
  const { coordinateVerifications, verifyCoordinates, measurementSource } = useGazeImport();
  const { canEdit } = useCapabilities();
  const [open, setOpen] = useState<'inspect' | 'verify' | null>(null);
  const setup = resolveLocalSetup(
    dataset,
    report.analysis.variant,
    report.confirmation?.imageId ?? null,
    report.group.referenceImage,
  );
  const recorded = coordinateVerifications[report.group.id];
  const verification = applicableVerification(
    recorded,
    verificationSubjectOf(report.group.id, setup.image, report.group.referenceImage?.sha256 ?? null),
  );
  // אימות אפשרי גם לפני שיש גרסת AOI מאושרת: הוא נוגע לתמונה ולקואורדינטות בלבד.
  const verifyBlockers = setup.blockers.filter(
    (blocker) => blocker !== 'no_approved_aoi' && blocker !== 'aoi_integrity_failed',
  );
  const isLocal = measurementSource === 'local_aoi';

  return (
    <div className="space-y-2">
      <h4 className="text-xs font-semibold text-ink-2">{isLocal ? 'אימות הקואורדינטות ותצוגת הקיבועים' : 'תצוגת הקיבועים'}</h4>
      {isLocal ? (
        <>
          {verification === null ? (
            <Badge tone="pending">
              {recorded === undefined
                ? 'הקואורדינטות טרם אומתו – המקטעים אינם נספרים'
                : 'האימות נעשה על תמונה או ייצוא אחרים – נדרש אימות חדש'}
            </Badge>
          ) : (
            <Badge tone="success">
              הקואורדינטות אומתו{verification.verifiedBy === null ? '' : ` · ${verification.verifiedBy}`}
              {verification.verifiedAt === null ? ' · טרם נשמר בריצה' : ` · ${formatDateTime(verification.verifiedAt)}`}
            </Badge>
          )}
          {setup.blockers.length === 0 ? null : (
            <ul className="space-y-0.5 text-sm text-warning-ink">
              {setup.blockers.map((blocker) => (
                <li key={blocker}>{LOCAL_AOI_BLOCKER_LABELS[blocker]}</li>
              ))}
            </ul>
          )}
        </>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          icon={<Eye size={15} aria-hidden="true" />}
          onClick={() => {
            setOpen('inspect');
          }}
        >
          תצוגת קיבועים
        </Button>
        {isLocal && canEdit ? (
          <>
            <Button
              size="sm"
              variant={verification === null ? 'primary' : 'secondary'}
              icon={<Crosshair size={15} aria-hidden="true" />}
              disabled={verifyBlockers.length > 0}
              onClick={() => {
                setOpen('verify');
              }}
            >
              {verification === null ? 'אימות קואורדינטות' : 'אימות מחדש'}
            </Button>
            {recorded === undefined ? null : (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  verifyCoordinates(report.group.id, null);
                }}
              >
                ביטול האימות
              </Button>
            )}
          </>
        ) : null}
      </div>
      {open === 'inspect' ? (
        <FixationInspectionDialog
          dataset={dataset}
          analysis={analysis}
          report={report}
          folder={folder}
          initialSectionKey={null}
          onClose={() => {
            setOpen(null);
          }}
        />
      ) : null}
      {open === 'verify' ? (
        <CoordinateVerificationDialog
          dataset={dataset}
          analysis={analysis}
          report={report}
          folder={folder}
          onClose={() => {
            setOpen(null);
          }}
        />
      ) : null}
    </div>
  );
}
