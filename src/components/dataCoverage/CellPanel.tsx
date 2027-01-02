import { useState } from 'react';
import { useNavigate } from 'react-router';
import { EMPTY_READINESS_FILTERS } from '../../hooks/coverageContext';
import { useCanSeeRawFiles } from '../../hooks/useCanSeeRawFiles';
import { useCoverageView, type CoverageState } from '../../hooks/useCoverage';
import { useEyeTracking } from '../../hooks/useEyeTracking';
import { useOpenForMeasurement } from '../../hooks/useOpenForMeasurement';
import type { CoverageCell, CoverageRow } from '../../models';
import { recordingKeyFor, referenceCode } from '../../services/analysisExports';
import { summarizeBook } from '../../services/bookLibrary';
import { issuesOfCell } from '../../services/coverageIssues';
import { NO_FIXATION_FILTERS } from '../../services/fixationQuery';
import { findIntactApprovedSet } from '../../services/localMeasurement';
import type { TaskDraft } from '../../services/taskEditing';
import {
  COVERAGE_FINDING_LABELS,
  coverageLanguageLabel,
  PRESENTATION_BASIS_LABELS,
  PRESENTATION_LABELS,
  storyLabel,
} from '../../utils/coverageLabels';
import { formatCount, formatNumber } from '../../utils/format';
import { VISIT_STATUS_LABELS } from '../../utils/integrityLabels';
import { AoiEditorDialog } from '../aoi/AoiEditorDialog';
import { OpenedExports } from '../files/OpenedExports';
import { RecordingDetailDrawer } from '../recordings/RecordingDetailDrawer';
import { BookViewerDialog } from '../stimuli/BookViewerDialog';
import { TaskFormDialog } from '../tasks/TaskFormDialog';
import { Button } from '../ui/Button';
import { LtrText } from '../ui/LtrText';
import { Modal } from '../ui/Modal';
import { countedTotals, formatSeconds } from './cellFacts';
import { IssueTaskButton } from './IssueTaskButton';
import { SpreadDecisionForm } from './SpreadDecisionForm';
import { SpreadImage } from './SpreadImage';
import { StatusBadge } from './StatusMark';
import { UnitDetails } from './UnitDetails';

type View = { kind: 'cell' } | { kind: 'recording'; id: string } | { kind: 'aoi' } | { kind: 'book' } | { kind: 'task'; draft: TaskDraft };

const HEADING = 'text-[0.9375rem] font-semibold text-ink';
const SECTION = 'space-y-3 border-t border-line pt-5';

interface CellPanelProps {
  state: CoverageState;
  row: CoverageRow;
  cell: CoverageCell;
  onClose: () => void;
}

/**
 * כל מה שידוע על כפולה אחת בקריאה אחת, והדרך אל כל כלי שמטפל בה. ההקלטה, הספר, עורך
 * ה-AOI והמשימה נפתחים במקום החלונית, וסגירתם מחזירה אליה.
 */
export function CellPanel({ state, row, cell, onClose }: CellPanelProps) {
  const { dataset, model, snapshot } = state;
  const [view, setView] = useState<View>({ kind: 'cell' });
  const navigate = useNavigate();
  const coverage = useCoverageView();
  const explorer = useEyeTracking();
  const canSeeFiles = useCanSeeRawFiles();
  const { openForMeasurement, busy, opened } = useOpenForMeasurement();
  const back = () => {
    setView({ kind: 'cell' });
  };
  const { edition } = row;
  if (view.kind === 'recording') return <RecordingDetailDrawer dataset={dataset} recordingId={view.id} onClose={back} />;
  if (view.kind === 'task') return <TaskFormDialog dataset={dataset} task={null} initialDraft={view.draft} onClose={back} />;
  if (view.kind === 'aoi') {
    return (
      <AoiEditorDialog
        dataset={dataset}
        image={cell.image}
        imageLabel={`כפולה ${formatNumber(cell.ordinal)}, גרסת תמונה ${formatNumber(cell.image.revision)}`}
        editionArchived={edition?.archivedOn != null}
        onClose={back}
      />
    );
  }
  if (view.kind === 'book' && edition !== null) {
    return <BookViewerDialog dataset={dataset} book={summarizeBook(dataset, edition, snapshot)} spreadsOnly initialImageId={cell.image.id} onClose={back} />;
  }

  const sections = cell.units.flatMap((unit) => unit.sections);
  const totals = countedTotals(cell);
  const issues = issuesOfCell(row, cell);
  const approvedAoi = findIntactApprovedSet(dataset, cell.image);
  const unverified = sections.find((section) => section.isLoaded && section.state === 'awaiting_coordinates' && section.groupSha256 !== null);
  const openExport = (enrichmentId: string, recordingId: string) => {
    const enrichment = snapshot?.enrichments.find((entry) => entry.id === enrichmentId);
    if (enrichment !== undefined) void openForMeasurement(enrichment, { recordingId });
  };
  const openFixations = () => {
    const codes = [...new Set([cell.image.id, ...sections.flatMap((section) => section.imageId ?? [])])].flatMap((id) => referenceCode(dataset, id) ?? []);
    explorer.setFilters({ ...NO_FIXATION_FILTERS, participants: [row.child.code], spreads: codes });
    explorer.setTab('fixations');
    void navigate('/eye-tracking');
  };
  const place = `${storyLabel(row.storyId, dataset.stories)} · ${coverageLanguageLabel(row.language)} · כפולה ${formatNumber(cell.ordinal)}`;
  return (
    <Modal variant="panel" title={`נבדק/ת ${row.child.code} – כפולה ${formatNumber(cell.ordinal)}`} description={place} onClose={onClose}>
      <div className="space-y-5">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={cell.status} />
            <span className="text-sm text-ink-2">
              {`הצגה: ${PRESENTATION_LABELS[cell.presentation]}${cell.presentationBasis === null ? '' : ` (${PRESENTATION_BASIS_LABELS[cell.presentationBasis]})`}`}
            </span>
          </div>
          {cell.findings.length === 0 ? null : (
            <ul aria-label="ממצאים" className="list-disc space-y-0.5 ps-5 text-sm text-ink-2">
              {cell.findings.map((finding) => (
                <li key={finding}>{COVERAGE_FINDING_LABELS[finding]}</li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!sections.some((section) => section.isLoaded)} onClick={openFixations}>
              צפייה בפיקסציות
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setView({ kind: 'book' });
              }}
            >
              פתיחת הכפולה
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setView({ kind: 'aoi' });
              }}
            >
              {approvedAoi === null ? 'עריכת AOI' : 'צפייה ב-AOI ועריכתו'}
            </Button>
            {canSeeFiles ? (
              <Button
                size="sm"
                onClick={() => {
                  coverage.setTab('enrichments');
                }}
              >
                ייבוא העשרה
              </Button>
            ) : null}
            {unverified === undefined ? null : (
              <Button size="sm" onClick={() => void navigate('/analysis')}>
                אימות קואורדינטות
              </Button>
            )}
            <Button size="sm" onClick={() => void navigate('/analysis')}>
              פתיחה בהכנה לניתוח
            </Button>
            {issues[0] === undefined ? null : (
              <IssueTaskButton
                dataset={dataset}
                issue={issues[0]}
                onCreate={(draft) => {
                  setView({ kind: 'task', draft });
                }}
              />
            )}
          </div>
          <OpenedExports opened={opened} busy={busy} />
        </div>

        <section aria-labelledby="coverage-cell-place" className={SECTION}>
          <h3 id="coverage-cell-place" className={HEADING}>
            זיהוי
          </h3>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
            {([
              ['נבדק/ת', <LtrText key="code" mono>{row.child.code}</LtrText>],
              ['מפגש', formatNumber(row.session.sequence)],
              ['ספר', storyLabel(row.storyId, dataset.stories)],
              ['שפת ההדפסה', coverageLanguageLabel(row.language)],
              ['מהדורה', <LtrText key="edition">{edition?.editionCode ?? '–'}</LtrText>],
              [row.numbering === 'research' ? 'מספר מחקרי' : 'כפולה (מקום, טרם הוגדר מספור מחקרי)', formatNumber(cell.ordinal)],
              ['מקום ברצף התמונות', formatNumber(cell.sequence)],
              ['כיסוי הביקורים', VISIT_STATUS_LABELS[cell.visitStatus]],
              ['עמודים מודפסים', cell.image.pageLabel === null ? 'לא נרשם' : <LtrText key="page">{cell.image.pageLabel}</LtrText>],
              ['גרסת התמונה', formatNumber(cell.image.revision)],
              ['גרסת AOI מאושרת', approvedAoi === null ? 'אין' : formatNumber(approvedAoi.versionNumber)],
            ] as const).map(([label, value]) => (
              <div key={label}>
                <dt className="text-ink-2">{label}</dt>
                <dd className="font-medium text-ink">{value}</dd>
              </div>
            ))}
          </dl>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              coverage.setReadinessFilters({ ...EMPTY_READINESS_FILTERS, search: row.child.code });
              coverage.setTab('readiness');
            }}
          >
            {`המוכנות של נבדק/ת ${row.child.code}`}
          </Button>
        </section>

        <section aria-labelledby="coverage-cell-image" className={SECTION}>
          <h3 id="coverage-cell-image" className={HEADING}>
            תמונת הכפולה
          </h3>
          <SpreadImage image={cell.image} aoi={approvedAoi} label={`${place}, גרסת תמונה ${formatNumber(cell.image.revision)}`} />
        </section>

        <section aria-labelledby="coverage-cell-data" className={SECTION}>
          <h3 id="coverage-cell-data" className={HEADING}>
            הקלטות ומיפוי
          </h3>
          <p className="text-sm text-ink-2">
            {totals === null
              ? 'אף מקטע של הכפולה אינו נספר כרגע, ולכן אין לה סכום מאושר. זה אינו אפס.'
              : `נספרים ${formatCount(totals.sections, 'מקטע אחד', 'מקטעים')}: ${formatSeconds(totals.printMs)} על טקסט ו-${formatSeconds(totals.illustrationMs)} על איור.`}
          </p>
          {cell.units.length === 0 ? (
            <p className="text-sm text-ink-2">
              {row.recordings.length === 0
                ? 'אין הקלטה שמשויכת לתנאי זה.'
                : `לתנאי משויכות ${formatCount(row.recordings.length, 'הקלטה אחת', 'הקלטות')}, אבל לא ידוע באיזו מהן הכפולה מופיעה.`}
            </p>
          ) : (
            <ul className="space-y-3">
              {cell.units.map((unit) => (
                <UnitDetails
                  key={unit.recording.id}
                  cell={cell}
                  canDecide={model.hasIntegrityRecords}
                  unit={unit}
                  recordingKey={recordingKeyFor(dataset, unit.recording) ?? 'הקלטה'}
                  snapshot={snapshot}
                  isOpening={busy}
                  onOpenRecording={() => {
                    setView({ kind: 'recording', id: unit.recording.id });
                  }}
                  onOpenExport={(enrichmentId) => {
                    openExport(enrichmentId, unit.recording.id);
                  }}
                />
              ))}
            </ul>
          )}
          {cell.units.length === 0
            ? row.recordings.map((recording) => (
                <Button
                  key={recording.id}
                  size="sm"
                  className="me-2"
                  onClick={() => {
                    setView({ kind: 'recording', id: recording.id });
                  }}
                >
                  פתיחת ההקלטה <LtrText mono>{recordingKeyFor(dataset, recording) ?? ''}</LtrText>
                </Button>
              ))
            : null}
        </section>

        <section aria-labelledby="coverage-cell-decision" className={SECTION}>
          <h3 id="coverage-cell-decision" className={HEADING}>
            האם הכפולה הוצגה
          </h3>
          <SpreadDecisionForm row={row} cell={cell} hasDecisions={model.hasDecisions} />
        </section>
      </div>
    </Modal>
  );
}
