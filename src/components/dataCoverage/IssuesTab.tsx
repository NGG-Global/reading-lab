import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useCoverageView, type CoverageState } from '../../hooks/useCoverage';
import type { CoverageIssue, CoverageLanguage, IssueSeverity } from '../../models';
import { recordingKeyFor } from '../../services/analysisExports';
import { COVERAGE_ISSUE_TYPES, EMPTY_ISSUE_FILTERS, filterIssues } from '../../services/coverageIssues';
import type { TaskDraft } from '../../services/taskEditing';
import { coverageLanguageLabel, ISSUE_SEVERITY_LABELS, ISSUE_TEXT, storyLabel } from '../../utils/coverageLabels';
import { formatCount, formatNumber } from '../../utils/format';
import { RecordingDetailDrawer } from '../recordings/RecordingDetailDrawer';
import { TaskFormDialog } from '../tasks/TaskFormDialog';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { EmptyState } from '../ui/EmptyState';
import { Field, INPUT_CLASS } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { SelectInput } from '../ui/SelectInput';
import { SEVERITY_TONES } from './coverageStyle';
import { IssueTaskButton } from './IssueTaskButton';
import { ParticipantPanel } from './ParticipantPanel';

const PAGE_SIZE = 50;
const SEVERITIES: readonly IssueSeverity[] = ['blocking', 'review', 'info'];
const LANGUAGES: readonly CoverageLanguage[] = ['hebrew', 'english'];

type OpenItem = { kind: 'recording'; id: string } | { kind: 'child'; id: string } | { kind: 'task'; draft: TaskDraft };

/** בעיות שנגזרות מהנתונים. הן אינן נשמרות, ונעלמות כשהסיבה טופלה; משימה נוצרת רק ביוזמת החוקר/ת. */
export function IssuesTab({ state }: { state: CoverageState }) {
  const { dataset, issues } = state;
  const { issueFilters: filters, setIssueFilters, setOpenCellKey, setTab } = useCoverageView();
  const navigate = useNavigate();
  const [open, setOpen] = useState<OpenItem | null>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const rows = useMemo(() => filterIssues(issues, filters), [issues, filters]);
  const recordings = useMemo(() => new Map(dataset.recordings.map((recording) => [recording.id, recording])), [dataset.recordings]);
  const researchers = useMemo(() => [...new Set(issues.flatMap((issue) => issue.researcherId ?? []))].sort(), [issues]);
  const types = useMemo(() => {
    const present = new Set(issues.map((issue) => issue.type));
    return COVERAGE_ISSUE_TYPES.filter((type) => present.has(type) || filters.type === type);
  }, [issues, filters.type]);
  const setFilters = (next: typeof filters) => {
    setIssueFilters(next);
    setLimit(PAGE_SIZE);
  };
  const handle = (issue: CoverageIssue) => {
    if (issue.cellKey !== null) {
      setOpenCellKey(issue.cellKey);
      setTab('matrix');
    } else if (issue.type === 'unresolved_page_turn') void navigate('/recordings');
    else if (issue.type === 'missing_edition') void navigate('/stimuli');
    else if (issue.recordingId !== null) setOpen({ kind: 'recording', id: issue.recordingId });
    else if (issue.childId !== null) setOpen({ kind: 'child', id: issue.childId });
    else void navigate('/analysis');
  };
  const close = () => {
    setOpen(null);
  };
  const isFiltered = Object.values(filters).some((value) => value !== '');
  return (
    <Card
      title="בעיות לטיפול"
      headingId="coverage-issues-heading"
      description="הרשימה נגזרת מהנתונים בכל כניסה. בעיה נעלמת מאליה כשהסיבה טופלה, ואף משימה אינה נוצרת בלי פעולה מפורשת."
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="קוד נבדק" className="w-36">
            {(control) => (
              <input
                {...control}
                type="search"
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
                className={INPUT_CLASS}
                value={filters.search}
                onChange={(event) => {
                  setFilters({ ...filters, search: event.target.value });
                }}
              />
            )}
          </Field>
          <Field label="חומרה" className="w-36">
            {(control) => (
              <SelectInput
                {...control}
                value={filters.severity}
                options={[{ value: '' as const, label: 'הכול' }, ...SEVERITIES.map((value) => ({ value, label: ISSUE_SEVERITY_LABELS[value] }))]}
                onChange={(severity) => {
                  setFilters({ ...filters, severity });
                }}
              />
            )}
          </Field>
          <Field label="סוג הבעיה" className="w-60">
            {(control) => (
              <SelectInput
                {...control}
                value={filters.type}
                options={[{ value: '' as const, label: 'כל הסוגים' }, ...types.map((value) => ({ value, label: ISSUE_TEXT[value].title }))]}
                onChange={(type) => {
                  setFilters({ ...filters, type });
                }}
              />
            )}
          </Field>
          <Field label="ספר" className="w-44">
            {(control) => (
              <SelectInput
                {...control}
                value={filters.storyId}
                options={[{ value: '', label: 'כל הספרים' }, ...dataset.stories.map((story) => ({ value: story.id, label: story.titleHe }))]}
                onChange={(storyId) => {
                  setFilters({ ...filters, storyId });
                }}
              />
            )}
          </Field>
          <Field label="שפת ההדפסה" className="w-36">
            {(control) => (
              <SelectInput
                {...control}
                value={filters.language}
                options={[{ value: '' as const, label: 'כל השפות' }, ...LANGUAGES.map((value) => ({ value, label: coverageLanguageLabel(value) }))]}
                onChange={(language) => {
                  setFilters({ ...filters, language });
                }}
              />
            )}
          </Field>
          <Field label="חוקר/ת" className="w-36">
            {(control) => (
              <SelectInput
                {...control}
                value={filters.researcherId}
                options={[{ value: '', label: 'כל החוקרים' }, ...researchers.map((code) => ({ value: code, label: code }))]}
                onChange={(researcherId) => {
                  setFilters({ ...filters, researcherId });
                }}
              />
            )}
          </Field>
          {isFiltered ? (
            <Button
              size="sm"
              onClick={() => {
                setFilters(EMPTY_ISSUE_FILTERS);
              }}
            >
              ניקוי הסינון
            </Button>
          ) : null}
        </div>
        <p role="status" className="text-sm text-ink-2">
          {`${formatCount(rows.length, 'בעיה אחת', 'בעיות')}${rows.length > limit ? `, מוצגות ${formatNumber(limit)} הראשונות` : ''}`}
        </p>
        {rows.length === 0 ? (
          <EmptyState
            compact
            title={issues.length === 0 ? 'לא נמצאו בעיות' : 'אין בעיות שמתאימות לסינון'}
            description={issues.length === 0 ? 'הבדיקה מכסה רק מה שתועד במערכת.' : 'אפשר לנקות את הסינון כדי לראות את כולן.'}
          />
        ) : (
          <ul aria-label="בעיות לטיפול" className="divide-y divide-line border-y border-line">
            {rows.slice(0, limit).map((issue) => {
              const text = ISSUE_TEXT[issue.type];
              const recording = issue.recordingId === null ? undefined : recordings.get(issue.recordingId);
              const place = [
                issue.storyId === null ? null : storyLabel(issue.storyId, dataset.stories),
                issue.language === null ? null : coverageLanguageLabel(issue.language),
                issue.ordinal === null
                  ? null
                  : issue.count > 1
                    ? `${formatNumber(issue.count)} כפולות, החל מכפולה ${formatNumber(issue.ordinal)}`
                    : `כפולה ${formatNumber(issue.ordinal)}`,
              ].filter((part) => part !== null);
              return (
                <li key={issue.key} className="flex flex-col gap-3 py-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0 space-y-1 text-sm">
                    <p className="flex flex-wrap items-center gap-2">
                      <Badge tone={SEVERITY_TONES[issue.severity]}>{ISSUE_SEVERITY_LABELS[issue.severity]}</Badge>
                      <span className="font-medium text-ink">{text.title}</span>
                      {issue.participantCode === null ? null : (
                        <LtrText mono className="text-ink">
                          {issue.participantCode}
                        </LtrText>
                      )}
                      {place.length === 0 ? null : <span className="text-ink-2">{place.join(' · ')}</span>}
                      {recording === undefined ? null : (
                        <LtrText mono className="text-ink-2">
                          {recordingKeyFor(dataset, recording) ?? 'הקלטה שטרם סווגה'}
                        </LtrText>
                      )}
                    </p>
                    <p className="leading-relaxed text-ink-2">
                      {text.explanation} {text.action}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      aria-label={`טיפול: ${text.title}${issue.participantCode === null ? '' : `, ${issue.participantCode}`}`}
                      onClick={() => {
                        handle(issue);
                      }}
                    >
                      מעבר לטיפול
                    </Button>
                    <IssueTaskButton
                      dataset={dataset}
                      issue={issue}
                      onCreate={(draft) => {
                        setOpen({ kind: 'task', draft });
                      }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {rows.length > limit ? (
          <Button
            size="sm"
            onClick={() => {
              setLimit(limit + PAGE_SIZE);
            }}
          >
            הצגת בעיות נוספות
          </Button>
        ) : null}
      </div>
      {open?.kind === 'recording' ? <RecordingDetailDrawer dataset={dataset} recordingId={open.id} onClose={close} /> : null}
      {open?.kind === 'child' ? <ParticipantPanel dataset={dataset} childId={open.id} onClose={close} /> : null}
      {open?.kind === 'task' ? <TaskFormDialog dataset={dataset} task={null} initialDraft={open.draft} onClose={close} /> : null}
    </Card>
  );
}
