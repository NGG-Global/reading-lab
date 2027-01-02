import { useDeferredValue, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useCoverageView } from '../../hooks/useCoverage';
import { useGazeAnalysis } from '../../hooks/useGazeAnalysis';
import { useGazeImport } from '../../hooks/useGazeImport';
import { useIntegrityReport, useIntegrityView } from '../../hooks/useIntegrity';
import type { IntegrityFinding, StudyDataset } from '../../models';
import { recordingKeyFor } from '../../services/analysisExports';
import { countIntegrity, filterFindings, groupFindings, recordingOfFinding, type IntegrityGrouping } from '../../services/dataIntegrity';
import { ISSUE_SEVERITY_LABELS } from '../../utils/coverageLabels';
import { formatCount, formatNumber } from '../../utils/format';
import { INTEGRITY_TEXT } from '../../utils/integrityLabels';
import { MEASUREMENT_SOURCE_LABELS } from '../../utils/labels';
import { SEVERITY_TONES } from '../dataCoverage/coverageStyle';
import { ParticipantPanel } from '../dataCoverage/ParticipantPanel';
import { RunSelector } from '../eyeTracking/RunSelector';
import { RecordingDetailDrawer } from '../recordings/RecordingDetailDrawer';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { EmptyState } from '../ui/EmptyState';
import { LtrText } from '../ui/LtrText';
import { DecisionHistory } from './DecisionHistory';
import { FindingDialog } from './FindingDialog';
import { findingPlace } from './findingPlace';
import { IntegrityFiltersBar } from './IntegrityFiltersBar';
import { IntegritySummary } from './IntegritySummary';

const PAGE_SIZE = 50;

function groupTitle(grouping: IntegrityGrouping, sample: IntegrityFinding, dataset: StudyDataset): string {
  const { participantCode, sessionNumber, storyId, language, type } = sample;
  const nowhere = { participantCode: null, sessionNumber: null, storyId: null, language: null, ordinal: null };
  const text =
    grouping === 'type'
      ? INTEGRITY_TEXT[type].title
      : findingPlace(
          {
            ...sample,
            ...nowhere,
            ...(grouping === 'participant' ? { participantCode } : grouping === 'session' ? { participantCode, sessionNumber } : { storyId, language }),
          },
          dataset.stories,
        );
  return text === '' ? 'ללא שיוך' : text;
}

type Open = { kind: 'finding'; key: string } | { kind: 'recording'; id: string } | { kind: 'child'; id: string };

function IntegrityReportView({ dataset }: { dataset: StudyDataset }) {
  const gaze = useGazeAnalysis(dataset);
  const { report, model } = useIntegrityReport(dataset, gaze);
  const { activeRun, hasRunChanges } = useGazeImport();
  const { filters, grouping } = useIntegrityView();
  const coverage = useCoverageView();
  const navigate = useNavigate();
  const [open, setOpen] = useState<Open | null>(null);
  const [page, setPage] = useState({ filters, limit: PAGE_SIZE });
  if (page.filters !== filters) setPage({ filters, limit: PAGE_SIZE });
  const rows = useMemo(() => filterFindings(report.findings, filters), [report.findings, filters]);
  const groups = useMemo(() => groupFindings(rows.slice(0, page.limit), grouping), [rows, page.limit, grouping]);
  const counts = useMemo(() => countIntegrity(report), [report]);
  const { measurement } = model;
  const selected = open?.kind === 'finding' ? report.findings.find((finding) => finding.key === open.key) : undefined;
  const close = () => {
    setOpen(null);
  };
  const targetOf = (finding: IntegrityFinding): { label: string; open: () => void } => {
    const { cellKey, recordingId, childId } = finding;
    if (finding.type === 'numbering_not_defined' || finding.type === 'aoi_missing') {
      return { label: 'מעבר לספרי הניסוי', open: () => void navigate('/stimuli') };
    }
    if (cellKey !== null) {
      return {
        label: 'פתיחת הכפולה בכיסוי הנתונים',
        open: () => {
          coverage.setOpenCellKey(cellKey);
          coverage.setTab('matrix');
          void navigate('/coverage');
        },
      };
    }
    if (recordingId !== null) return { label: 'פתיחת ההקלטה', open: () => { setOpen({ kind: 'recording', id: recordingId }); } };
    if (childId !== null) return { label: 'פתיחת כרטיס הנבדק/ת', open: () => { setOpen({ kind: 'child', id: childId }); } };
    return { label: 'מעבר להכנה לניתוח', open: () => void navigate('/analysis') };
  };
  return (
    <>
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface p-4 shadow-xs">
        <div className="w-full sm:w-80">
          <RunSelector dataset={dataset} />
        </div>
        <p role="status" className="w-full text-sm text-ink-2 sm:w-auto sm:min-w-64 sm:flex-1">
          {measurement === null ? (
            'לא נבחרה ריצת ניתוח ולא נפתחו קבצים, ולכן המדידות עצמן לא נבדקו ומוצגות כ"–". הממצאים האחרים נגזרים מרשומות המחקר.'
          ) : activeRun === null ? (
            `נבדקו הקבצים הפתוחים בביקור זה בלבד. ${MEASUREMENT_SOURCE_LABELS[measurement.source]}.`
          ) : (
            <>
              נבדקה הריצה <LtrText mono>{activeRun.code}</LtrText>, {MEASUREMENT_SOURCE_LABELS[measurement.source]}.
              {hasRunChanges ? ' שינויים שלא נשמרו אינם נספרים.' : ''}
            </>
          )}
        </p>
      </div>
      {report.blocked.length === 0 ? null : (
        <div role="alert" className="rounded-lg border border-danger-line bg-danger-soft px-4 py-3 text-sm text-danger-ink">
          <p className="font-medium">
            {`${formatCount(counts.blocking ?? 0, 'סתירה מהותית אחת עוצרת', 'סתירות מהותיות עוצרות')} את הייצוא של הקבצים האלה:`}
          </p>
          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            {report.blocked.map((entry) => (
              <li key={entry.filename}>
                <LtrText mono>{entry.filename}</LtrText>
              </li>
            ))}
          </ul>
          <p className="mt-1">קובץ H3 אינו נשען על נתוני מבט, ואפשר לייצא אותו.</p>
        </div>
      )}
      <IntegritySummary counts={counts} />
      <Card
        title="ממצאים"
        headingId="integrity-findings-heading"
        description="הרשימה נגזרת מהנתונים בכל כניסה. דבר אינו נמחק, מתוקן או יוצא מהחישוב בלי פעולה מפורשת."
        actions={
          <Link to="/coverage" className="inline-flex min-h-10 items-center text-sm text-accent-ink underline underline-offset-2">
            לכיסוי נתוני המחקר
          </Link>
        }
      >
        <div className="space-y-4">
          <IntegrityFiltersBar dataset={dataset} findings={report.findings} />
          <p role="status" className="text-sm text-ink-2">
            {`${formatCount(rows.length, 'ממצא אחד', 'ממצאים')}${rows.length > page.limit ? `, מוצגים ${formatNumber(page.limit)} הראשונים` : ''}`}
          </p>
          {rows.length === 0 ? (
            <EmptyState
              compact
              title={report.findings.length === 0 ? 'לא נמצאו בעיות' : 'אין ממצאים שמתאימים לסינון'}
              description={
                measurement === null ? 'המדידות לא נבדקו. כדי לבדוק אותן יש לבחור ריצת ניתוח.' : 'הבדיקה מכסה רק את הריצה שנבחרה ואת מה שתועד במערכת.'
              }
            />
          ) : (
            groups.map((group) => (
              <section key={group.key} aria-label={grouping === 'none' ? 'ממצאי תקינות' : groupTitle(grouping, group.sample, dataset)}>
                {grouping === 'none' ? null : (
                  <h3 className="bg-surface-sunken px-3 py-2 text-sm font-semibold text-ink">
                    {groupTitle(grouping, group.sample, dataset)}
                    <span className="ms-2 font-normal text-ink-2">{formatNumber(group.findings.length)}</span>
                  </h3>
                )}
                <ul className="divide-y divide-line border-y border-line">
                  {group.findings.map((finding) => {
                    const text = INTEGRITY_TEXT[finding.type];
                    const recording = recordingOfFinding(dataset, finding);
                    const place = findingPlace(finding, dataset.stories);
                    return (
                      <li key={finding.key} className="flex flex-col gap-3 py-3 lg:flex-row lg:items-start lg:justify-between">
                        <div className="min-w-0 space-y-1 text-sm">
                          <p className="flex flex-wrap items-center gap-2">
                            <Badge tone={SEVERITY_TONES[finding.severity]}>{ISSUE_SEVERITY_LABELS[finding.severity]}</Badge>
                            {finding.state === 'resolved' ? <Badge tone="success">הוכרע</Badge> : null}
                            <span className="font-medium text-ink">{text.title}</span>
                            {finding.count > 1 ? <span className="text-ink-2 tabular-nums">{`(${formatNumber(finding.count)})`}</span> : null}
                            {recording === null ? null : (
                              <LtrText mono className="text-ink-2">
                                {recordingKeyFor(dataset, recording) ?? 'הקלטה שטרם סווגה'}
                              </LtrText>
                            )}
                          </p>
                          {place === '' ? null : <p className="text-ink">{place}</p>}
                          <p className="leading-relaxed text-ink-2">{text.consequence}</p>
                        </div>
                        <Button
                          size="sm"
                          className="shrink-0 self-start"
                          aria-label={`בדיקה וטיפול: ${text.title}${place === '' ? '' : `, ${place}`}`}
                          onClick={() => {
                            setOpen({ kind: 'finding', key: finding.key });
                          }}
                        >
                          בדיקה וטיפול
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))
          )}
          {rows.length > page.limit ? (
            <Button
              size="sm"
              onClick={() => {
                setPage({ filters, limit: page.limit + PAGE_SIZE });
              }}
            >
              הצגת ממצאים נוספים
            </Button>
          ) : null}
        </div>
      </Card>
      <DecisionHistory dataset={dataset} />
      {selected === undefined ? null : (
        <FindingDialog
          key={selected.key}
          dataset={dataset}
          finding={selected}
          gaze={gaze}
          blocked={report.blocked}
          hasRecords={model.hasIntegrityRecords}
          target={targetOf(selected)}
          onClose={close}
        />
      )}
      {open?.kind === 'recording' ? <RecordingDetailDrawer dataset={dataset} recordingId={open.id} onClose={close} /> : null}
      {open?.kind === 'child' ? <ParticipantPanel dataset={dataset} childId={open.id} onClose={close} /> : null}
    </>
  );
}

/** עמוד התקינות. החישוב נדחה עד שהעמוד מוצג, כמו בעמוד הכיסוי. */
export function IntegrityWorkspace({ dataset }: { dataset: StudyDataset }) {
  const ready = useDeferredValue<StudyDataset | null>(dataset, null);
  return ready === null ? (
    <p role="status" className="text-sm text-ink-2">
      בודק את תקינות הנתונים…
    </p>
  ) : (
    <div className="space-y-5 md:space-y-6">
      <IntegrityReportView dataset={ready} />
    </div>
  );
}
