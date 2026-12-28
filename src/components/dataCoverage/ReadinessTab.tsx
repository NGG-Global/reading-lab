import { ChevronDown } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { EMPTY_READINESS_FILTERS, type Hypothesis } from '../../hooks/coverageContext';
import { useCoverageView, type CoverageState } from '../../hooks/useCoverage';
import type { ReadinessAction, ReadinessStatus } from '../../models';
import { EMPTY_COVERAGE_FILTERS } from '../../services/coverageQuery';
import type { ChildReadiness } from '../../services/coverageReadiness';
import { cn } from '../../utils/cn';
import { READINESS_ACTION_LABELS, READINESS_STATUS_LABELS, readinessReasonText } from '../../utils/coverageLabels';
import { formatCount } from '../../utils/format';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Field, INPUT_CLASS } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { SelectInput } from '../ui/SelectInput';
import { RUN_SELECTOR_ID } from './coverageStyle';
import { ParticipantPanel } from './ParticipantPanel';
import { ParticipantSummary } from './ParticipantSummary';
import { ReadinessBadge } from './ReadinessBadge';

const HYPOTHESES: readonly Hypothesis[] = ['h1', 'h2', 'h3'];
const STATUSES: readonly ReadinessStatus[] = ['ready', 'awaiting_approval', 'needs_review', 'missing', 'undetermined', 'not_included'];
const COLUMNS = [
  { key: 'hebrew', label: 'עברית' },
  { key: 'english', label: 'אנגלית' },
  { key: 'questionnaire', label: 'שאלון' },
  { key: 'age', label: 'גיל' },
  { key: 'pageTurn', label: 'ספר בכתב מומצא' },
  { key: 'h1', label: 'H1' },
  { key: 'h2', label: 'H2' },
  { key: 'h3', label: 'H3' },
] as const;

const HEAD = 'border-b border-line-strong bg-surface-sunken px-3 py-2.5 text-start text-xs font-medium whitespace-nowrap text-ink-2';
const CELL = 'border-b border-line px-3 py-2 align-middle text-[0.8125rem]';

/** פעולות שנעשות בכרטיס הנבדק/ת; השאר נעשות במטריצה או בעמוד אחר. */
const IN_PARTICIPANT_CARD: ReadonlySet<ReadinessAction> = new Set(['document_session', 'add_recording', 'document_book', 'complete_questionnaire', 'enter_age']);

function reasonsOf(entry: ChildReadiness): string[] {
  const cells = [entry.hebrew, entry.english, entry.questionnaire, entry.age, entry.pageTurn, entry.h1, entry.h2, entry.h3];
  return [...new Set(cells.flatMap((cell) => cell.reasons).map(readinessReasonText))];
}

/** טבלת המוכנות: שורה לכל ילד/ה. הזכאות לכל השערה נקבעת בנפרד, בכללים של עמוד ההכנה לניתוח. */
export function ReadinessTab({ state }: { state: CoverageState }) {
  const { dataset, readiness, gaze, model } = state;
  const view = useCoverageView();
  const { readinessFilters: filters, setReadinessFilters: setFilters } = view;
  const navigate = useNavigate();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [openChildId, setOpenChildId] = useState<string | null>(null);
  const rows = useMemo(() => {
    const search = filters.search.trim().toLowerCase();
    return readiness.filter((entry) => {
      if (search !== '' && !entry.child.code.toLowerCase().includes(search)) return false;
      if (filters.status === '') return true;
      const cells = filters.hypothesis === '' ? HYPOTHESES.map((key) => entry[key]) : [entry[filters.hypothesis]];
      return cells.some((cell) => cell.status === filters.status);
    });
  }, [readiness, filters]);
  const act = (entry: ChildReadiness) => {
    const { action, child } = entry;
    if (IN_PARTICIPANT_CARD.has(action)) setOpenChildId(child.id);
    else if (action === 'classify_recordings' || action === 'code_page_turn' || action === 'decide_h3') void navigate('/recordings');
    else if (action === 'prepare_reference' || action === 'approve_aoi') void navigate('/stimuli');
    else if (action === 'select_run' && dataset.analysisRuns.some((run) => run.archivedOn === null)) {
      document.getElementById(RUN_SELECTOR_ID)?.querySelector('select')?.focus();
    } else if (action === 'select_run' || action === 'choose_session' || action === 'confirm_cdi_scoring' || action === 'verify_coordinates') void navigate('/analysis');
    else {
      view.setFilters({ ...EMPTY_COVERAGE_FILTERS, search: child.code });
      view.setTab('matrix');
    }
  };
  const isFiltered = filters.search !== '' || filters.status !== '' || filters.hypothesis !== '';
  return (
    <Card
      title="מוכנות הנבדקים לניתוח"
      headingId="coverage-readiness-heading"
      description="הזכאות נקבעת לכל השערה בנפרד. חוסר בתנאי אחד אינו מוציא ילד/ה מהמחקר כולו. H3 אינה תלויה במיפוי, בהעשרות או בשאלון."
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="קוד נבדק" className="w-40">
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
          <Field label="השערה" className="w-36">
            {(control) => (
              <SelectInput
                {...control}
                value={filters.hypothesis}
                options={[{ value: '' as const, label: 'כל ההשערות' }, ...HYPOTHESES.map((value) => ({ value, label: value.toUpperCase() }))]}
                onChange={(hypothesis) => {
                  setFilters({ ...filters, hypothesis });
                }}
              />
            )}
          </Field>
          <Field label="סטטוס" className="w-44">
            {(control) => (
              <SelectInput
                {...control}
                value={filters.status}
                options={[{ value: '' as const, label: 'כל הסטטוסים' }, ...STATUSES.map((value) => ({ value, label: READINESS_STATUS_LABELS[value] }))]}
                onChange={(status) => {
                  setFilters({ ...filters, status });
                }}
              />
            )}
          </Field>
          {isFiltered ? (
            <Button
              size="sm"
              onClick={() => {
                setFilters(EMPTY_READINESS_FILTERS);
              }}
            >
              ניקוי הסינון
            </Button>
          ) : null}
          <p role="status" className="pb-2 text-sm text-ink-2">
            {`מוצגים ${formatCount(rows.length, 'נבדק/ת אחד/ת', 'נבדקים')}`}
          </p>
        </div>
        {rows.length === 0 ? (
          <p className="text-sm text-ink-2">{readiness.length === 0 ? 'אין עדיין נבדקים במחקר.' : 'אין נבדקים שמתאימים לסינון.'}</p>
        ) : (
          <div className="scroll-thin @container relative max-h-[70vh] overflow-auto rounded-lg border border-line" tabIndex={0} role="region" aria-label="טבלת המוכנות">
            <table className="w-full border-separate border-spacing-0">
              <thead className="sticky top-0 z-20">
                <tr>
                  <th scope="col" className={cn(HEAD, 'sticky start-0 z-10')}>
                    נבדק/ת
                  </th>
                  {COLUMNS.map((column) => (
                    <th key={column.key} scope="col" className={HEAD}>
                      {column.label}
                    </th>
                  ))}
                  <th scope="col" className={HEAD}>
                    הפעולה הבאה
                  </th>
                  <th scope="col" className={HEAD}>
                    סיבות פתוחות
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((entry) => {
                  const { child } = entry;
                  const isOpen = expanded.has(child.id);
                  const reasons = reasonsOf(entry);
                  return (
                    <Fragment key={child.id}>
                      <tr className="bg-surface">
                        <th scope="row" className={cn(CELL, 'sticky start-0 z-10 bg-surface py-1 text-start')}>
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            aria-label={`סיכום של נבדק/ת ${child.code}`}
                            onClick={() => {
                              const next = new Set(expanded);
                              if (isOpen) next.delete(child.id);
                              else next.add(child.id);
                              setExpanded(next);
                            }}
                            className="flex min-h-11 items-center gap-1.5 rounded-md pe-2 font-medium text-ink hover:text-accent-ink"
                          >
                            <ChevronDown size={16} aria-hidden="true" className={cn('shrink-0 transition-transform', !isOpen && 'rotate-90')} />
                            <LtrText mono>{child.code}</LtrText>
                          </button>
                        </th>
                        {COLUMNS.map((column) => (
                          <td key={column.key} className={cn(CELL, 'whitespace-nowrap')}>
                            <ReadinessBadge cell={entry[column.key]} />
                          </td>
                        ))}
                        <td className={cn(CELL, 'min-w-44')}>
                          {entry.action === 'none' ? (
                            <span className="text-ink-2">{READINESS_ACTION_LABELS.none}</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                act(entry);
                              }}
                              className="min-h-10 text-start text-accent-ink underline underline-offset-2"
                            >
                              {READINESS_ACTION_LABELS[entry.action]}
                            </button>
                          )}
                        </td>
                        <td className={cn(CELL, 'min-w-64 text-ink-2')}>
                          {reasons.slice(0, 2).join(' · ') || '–'}
                          {reasons.length > 2 ? ` · ועוד ${String(reasons.length - 2)}` : ''}
                        </td>
                      </tr>
                      {isOpen ? (
                        <tr>
                          <td colSpan={COLUMNS.length + 3} className="border-b border-line p-0">
                            <ParticipantSummary
                              dataset={dataset}
                              entry={entry}
                              cdiScoringVerified={gaze.options.cdiScoringVerified}
                              hasMeasurement={model.measurement !== null}
                            />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {openChildId === null ? null : (
        <ParticipantPanel
          dataset={dataset}
          childId={openChildId}
          onClose={() => {
            setOpenChildId(null);
          }}
        />
      )}
    </Card>
  );
}
