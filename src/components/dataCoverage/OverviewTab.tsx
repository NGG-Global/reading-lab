import { useNavigate } from 'react-router';
import { EMPTY_READINESS_FILTERS, type Hypothesis } from '../../hooks/coverageContext';
import { useCoverageView, type CoverageState } from '../../hooks/useCoverage';
import { useParticipantFilters } from '../../hooks/useParticipantFilters';
import { useRecordingFilters } from '../../hooks/useRecordingFilters';
import type { CoverageStatus } from '../../models';
import { participatingRows } from '../../services/coverage';
import { EMPTY_COVERAGE_FILTERS } from '../../services/coverageQuery';
import { COVERAGE_PROGRESS_KEYS, type CoverageProgressKey } from '../../services/coverageSummary';
import { EMPTY_FILTERS } from '../../services/participantTable';
import { EMPTY_RECORDING_FILTERS } from '../../services/recordingTable';
import { cn } from '../../utils/cn';
import { PROGRESS_LABELS } from '../../utils/coverageLabels';
import { formatCount, formatNumber, formatPercent, MISSING_VALUE } from '../../utils/format';
import { Card } from '../ui/Card';
import { Meter } from '../ui/Meter';
import { StatusSummary } from './StatusSummary';

interface FigureProps {
  label: string;
  value: number | null;
  note?: string;
  onOpen: () => void;
}

/** מספר אחד, שלחיצה עליו פותחת את הרשומות שמאחוריו. */
function Figure({ label, value, note, onOpen }: FigureProps) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-h-24 flex-col items-start rounded-lg border border-line bg-surface p-3 text-start shadow-xs transition-colors hover:border-line-strong hover:bg-surface-hover"
    >
      <span className="text-[0.8125rem] leading-5 text-ink-2">{label}</span>
      <span className={cn('mt-1 text-2xl leading-8 font-semibold tabular-nums', value === null ? 'text-ink-3' : 'text-ink')}>
        {value === null ? MISSING_VALUE : formatNumber(value)}
        {value === null ? <span className="sr-only"> לא ידוע</span> : null}
      </span>
      {note === undefined ? null : <span className="text-xs leading-5 text-ink-3">{note}</span>}
    </button>
  );
}

const FIGURES_CLASS = 'grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4';

/** מוני הסקירה ומדדי ההתקדמות. ערך שאינו ידוע הוא "–", ומכנה חסר לעולם אינו 0%. */
export function OverviewTab({ state }: { state: CoverageState }) {
  const { summary, model } = state;
  const view = useCoverageView();
  const navigate = useNavigate();
  const participants = useParticipantFilters();
  const recordings = useRecordingFilters();
  const hasMeasurement = model.measurement !== null;

  const openMatrix = (statuses: readonly CoverageStatus[]) => {
    view.setFilters({ ...EMPTY_COVERAGE_FILTERS, statuses });
    view.setTab('matrix');
  };
  const openReadiness = (hypothesis: Hypothesis) => {
    view.setReadinessFilters({ ...EMPTY_READINESS_FILTERS, hypothesis, status: 'ready' });
    view.setTab('readiness');
  };
  const openParticipants = () => {
    participants.setFilters(EMPTY_FILTERS);
    void navigate('/participants');
  };
  const openRecordings = (pendingOnly: boolean) => {
    recordings.setFilters({ ...EMPTY_RECORDING_FILTERS, classification: pendingOnly ? ['pending'] : [] });
    void navigate('/recordings');
  };
  const progressTarget: Record<CoverageProgressKey, () => void> = {
    classification: () => {
      openRecordings(true);
    },
    references: () => void navigate('/stimuli'),
    aoi: () => void navigate('/stimuli'),
    enrichment: () => {
      openMatrix(['missing_enrichment']);
    },
    coordinates: () => void navigate('/analysis'),
    approval: () => {
      openMatrix(['mapped_pending_review', 'partially_complete', 'awaiting_coordinate_verification']);
    },
    questionnaire: () => {
      view.setIssueFilters({ ...view.issueFilters, search: '', severity: '', type: 'missing_cdi', researcherId: '', storyId: '', language: '' });
      view.setTab('issues');
    },
    page_turn: () => {
      view.setIssueFilters({ ...view.issueFilters, search: '', severity: '', type: 'unresolved_page_turn', researcherId: '', storyId: '', language: '' });
      view.setTab('issues');
    },
  };
  const noRun = hasMeasurement ? undefined : 'נדרשת ריצת ניתוח';
  return (
    <div className="space-y-6">
      <section aria-labelledby="coverage-records-heading" className="space-y-3">
        <h2 id="coverage-records-heading" className="text-[0.9375rem] font-semibold text-ink">
          נבדקים והקלטות
        </h2>
        <div className={FIGURES_CLASS}>
          <Figure
            label="נבדקים"
            value={summary.participants}
            {...(summary.withdrawn > 0 ? { note: `ועוד ${formatCount(summary.withdrawn, 'אחד/ת שפרש/ה', 'שפרשו')}, שאינם נספרים` } : {})}
            onOpen={openParticipants}
          />
          <Figure
            label="נבדקים עם הקלטות"
            value={summary.participantsWithRecordings}
            note={`מתוך ${formatNumber(summary.participants)}`}
            onOpen={openParticipants}
          />
          <Figure
            label="הקלטות רשומות"
            value={summary.recordings}
            onOpen={() => {
              openRecordings(false);
            }}
          />
          <Figure
            label="הקלטות שממתינות לסיווג"
            value={summary.awaitingClassification}
            note={`מתוך ${formatNumber(summary.recordings)}`}
            onOpen={() => {
              openRecordings(true);
            }}
          />
        </div>
      </section>
      <section aria-labelledby="coverage-mapping-heading" className="space-y-3">
        <h2 id="coverage-mapping-heading" className="text-[0.9375rem] font-semibold text-ink">
          מיפוי ואישור
        </h2>
        <div className={FIGURES_CLASS}>
          <Figure
            label="העשרות במאגר"
            value={summary.enrichments}
            {...(summary.enrichments === null ? { note: 'רשימת הייצואים אינה זמינה' } : {})}
            onOpen={() => {
              view.setTab('enrichments');
            }}
          />
          <Figure
            label="צירופים צפויים של הקלטה וכפולה"
            value={summary.expectedCombinations}
            note={`לפי כפולות שתועד שהוצגו. לא נקבע לגבי ${formatNumber(summary.unknownPresentation)} כפולות`}
            onOpen={() => {
              openMatrix([]);
            }}
          />
          <Figure
            label="צירופים עם נתונים ממופים"
            value={summary.combinationsWithData}
            onOpen={() => {
              openMatrix(['approved', 'partially_complete', 'mapped_pending_review', 'awaiting_coordinate_verification', 'missing_aoi', 'mapping_problem', 'conflict', 'no_valid_fixations']);
            }}
          />
          <Figure
            label="כפולות שממתינות לאימות מיפוי"
            value={summary.awaitingVerification}
            {...(noRun === undefined ? {} : { note: noRun })}
            onOpen={() => {
              openMatrix(['awaiting_coordinate_verification']);
            }}
          />
          <Figure
            label="צירופים שאושרו"
            value={summary.approvedCombinations}
            note={noRun ?? `מתוך ${formatNumber(summary.expectedCombinations)} צפויים`}
            onOpen={() => {
              openMatrix(['approved', 'partially_complete']);
            }}
          />
        </div>
      </section>
      <section aria-labelledby="coverage-ready-heading" className="space-y-3">
        <h2 id="coverage-ready-heading" className="text-[0.9375rem] font-semibold text-ink">
          מוכנים לניתוח
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {(['h1', 'h2', 'h3'] as const).map((hypothesis) => (
            <Figure
              key={hypothesis}
              label={`מוכנים ל-${hypothesis.toUpperCase()}`}
              value={summary.ready[hypothesis]}
              note={hypothesis !== 'h3' && noRun !== undefined ? noRun : `מתוך ${formatNumber(summary.participants)} נבדקים`}
              onOpen={() => {
                openReadiness(hypothesis);
              }}
            />
          ))}
        </div>
      </section>
      <div className="grid gap-5 xl:grid-cols-2">
        <Card title="התקדמות" headingId="coverage-progress-heading" description="לכל מדד מוצגים המונה והמכנה. לחיצה פותחת את מה שנותר.">
          <ul className="space-y-1">
            {COVERAGE_PROGRESS_KEYS.map((key) => {
              const ratio = summary.progress[key];
              const percent = ratio === null || ratio.denominator === 0 ? null : (ratio.numerator / ratio.denominator) * 100;
              const { label, unit } = PROGRESS_LABELS[key];
              return (
                <li key={key}>
                  <button
                    type="button"
                    onClick={progressTarget[key]}
                    className="block w-full rounded-md px-2 py-2 text-start transition-colors hover:bg-surface-hover"
                  >
                    <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                      <span className="font-medium text-ink">{label}</span>
                      <span className="text-ink-2 tabular-nums">
                        {ratio === null
                          ? 'לא ידוע'
                          : ratio.denominator === 0
                            ? `אין עדיין ${unit} לחישוב`
                            : `${formatNumber(ratio.numerator)} מתוך ${formatNumber(ratio.denominator)} ${unit} · ${formatPercent(percent)}`}
                      </span>
                    </span>
                    {percent === null ? (
                      <span aria-hidden="true" className="mt-1.5 block h-1.5 rounded-full border border-dashed border-line-strong" />
                    ) : (
                      <Meter percent={percent} label={label} className="mt-1.5" />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
        <Card title="מצב הכפולות" headingId="coverage-statuses-heading" description="כל כפולה בכל קריאה של ספר מודפס, לפי הסטטוס הראשי שלה.">
          <StatusSummary rows={participatingRows(model.rows)} onOpen={openMatrix} />
        </Card>
      </div>
    </div>
  );
}
