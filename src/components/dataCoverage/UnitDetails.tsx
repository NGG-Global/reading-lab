import type { CoverageUnit, ResearchFileSnapshot } from '../../models';
import { storedEnrichmentOf } from '../../services/pupilStorage';
import { UNIT_STATE_LABELS } from '../../utils/coverageLabels';
import { formatNumber } from '../../utils/format';
import {
  APPROVAL_PART_LABELS,
  GAZE_SECTION_BLOCKER_LABELS,
  GAZE_SECTION_CONFLICT_LABELS,
  GAZE_SECTION_FLAG_LABELS,
} from '../../utils/labels';
import { researchLocalTime } from '../../utils/researchTime';
import { exportName } from '../analysis/pupilGroupName';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { LtrText } from '../ui/LtrText';
import { formatClipMs, sectionCounts } from './cellFacts';

const BLOCKER_TEXT: Readonly<Record<string, string>> = {
  ...APPROVAL_PART_LABELS,
  ...GAZE_SECTION_FLAG_LABELS,
  ...GAZE_SECTION_BLOCKER_LABELS,
  ...GAZE_SECTION_CONFLICT_LABELS,
};

interface UnitDetailsProps {
  unit: CoverageUnit;
  recordingKey: string;
  snapshot: ResearchFileSnapshot | null;
  onOpenRecording: () => void;
  onOpenExport: (enrichmentId: string) => void;
  isOpening: boolean;
}

/** הקלטה אחת של הכפולה: פרקי הזמן שבהם סומנה, המקטעים הממופים והייצואים שטרם נפתחו. */
export function UnitDetails({ unit, recordingKey, snapshot, onOpenRecording, onOpenExport, isOpening }: UnitDetailsProps) {
  const time = researchLocalTime(unit.recording.recordedAt);
  return (
    <li className="space-y-3 rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <LtrText mono className="font-medium text-ink">
            {recordingKey}
          </LtrText>
          {time === null ? null : <LtrText className="text-ink-2">{`${time.date} ${time.time}`}</LtrText>}
          <Badge tone={unit.state === 'approved' ? 'success' : unit.state === 'conflict' || unit.state === 'blocked' || unit.state === 'outdated' ? 'danger' : 'pending'}>
            {UNIT_STATE_LABELS[unit.state]}
          </Badge>
        </div>
        <Button size="sm" onClick={onOpenRecording} aria-label={`פתיחת ההקלטה ${recordingKey}`}>
          פתיחת ההקלטה
        </Button>
      </div>
      <p className="text-sm text-ink-2">
        {unit.visits.length === 0 ? (
          'לא סומנו זמני הצגה בציר הכפולות.'
        ) : (
          <>
            {unit.visits.length === 1 ? 'הוצגה בזמן הווידאו ' : `הוצגה ${formatNumber(unit.visits.length)} פעמים, בזמני הווידאו `}
            {unit.visits.map((visit, index) => (
              <span key={visit.id}>
                {index > 0 ? ', ' : ''}
                <LtrText className="tabular-nums">{`${formatClipMs(visit.startMs)}–${formatClipMs(visit.endMs)}`}</LtrText>
              </span>
            ))}
          </>
        )}
      </p>
      {unit.sections.map((section) => {
        const enrichment = section.groupSha256 === null ? null : storedEnrichmentOf(snapshot, section.groupSha256);
        const reasons = [...new Set(section.blockers)];
        return (
          <div key={section.key} className="space-y-2 border-t border-line pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-ink">
                {section.groupSha256 === null ? 'קובץ במיפוי כללי' : exportName(section.groupSha256)}
                <span className="text-ink-2">
                  {` · ${UNIT_STATE_LABELS[section.state]} · ${section.isReferenceConfirmed ? 'שיוך התמונה אושר' : 'שיוך התמונה טרם אושר'}`}
                  {section.aoiVersion === '' ? '' : ' · AOI '}
                  {section.aoiVersion === '' ? null : <LtrText>{section.aoiVersion}</LtrText>}
                </span>
              </p>
              {section.isLoaded || enrichment === null ? null : (
                <Button
                  size="sm"
                  disabled={isOpening}
                  onClick={() => {
                    onOpenExport(enrichment.id);
                  }}
                >
                  פתיחת הקבצים לבדיקה
                </Button>
              )}
            </div>
            <dl className="grid grid-cols-2 gap-x-5 gap-y-1.5 text-sm sm:grid-cols-3 lg:grid-cols-4">
              {sectionCounts(section).map((entry) => (
                <div key={entry.label} className="flex items-baseline justify-between gap-2 border-b border-line pb-1">
                  <dt className="text-ink-2">{entry.label}</dt>
                  <dd className="font-medium text-ink tabular-nums">{entry.value}</dd>
                </div>
              ))}
            </dl>
            {section.isLoaded ? null : <p className="text-xs text-ink-2">הסכומים הם אלה שנשמרו בריצה. הקבצים עצמם אינם פתוחים.</p>}
            {reasons.length === 0 ? null : (
              <ul className="list-disc space-y-0.5 ps-5 text-sm text-ink-2">
                {reasons.map((code) => (
                  <li key={code}>{BLOCKER_TEXT[code] ?? code}</li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
      {unit.storedEnrichments.map((enrichment) => (
        <div key={enrichment.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-sm">
          <p className="text-ink">
            {exportName(enrichment.groupSha256)}
            <span className="text-ink-2"> · שמור במאגר, טרם נפתח. הספירות אינן ידועות עד לפתיחה.</span>
          </p>
          <Button
            size="sm"
            disabled={isOpening}
            onClick={() => {
              onOpenExport(enrichment.id);
            }}
          >
            פתיחה בהכנה לניתוח
          </Button>
        </div>
      ))}
      {unit.sections.length === 0 && unit.storedEnrichments.length === 0 ? (
        <p className="text-sm text-ink-2">אין מיפוי מיובא של הכפולה בהקלטה זו.</p>
      ) : null}
    </li>
  );
}
