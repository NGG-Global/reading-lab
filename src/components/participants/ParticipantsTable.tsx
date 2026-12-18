import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Story } from '../../models';
import type {
  ParticipantSort,
  ParticipantSortKey,
  VisibleRow,
} from '../../services/participantTable';
import { cn } from '../../utils/cn';
import { formatAgeMonths, formatDate, MISSING_VALUE } from '../../utils/format';
import { SEX_LABELS } from '../../utils/labels';
import { LtrText } from '../ui/LtrText';
import { ConditionBadge } from './ConditionBadge';
import { getSessionLabel } from './SessionPicker';
import { QuestionnaireBadge } from './QuestionnaireBadge';
import { ResearchStatusBadge } from './ResearchStatusBadge';

const HEADER_CELL = 'px-3 py-1.5 text-start font-medium whitespace-nowrap';
const BODY_CELL = 'px-3 py-2 align-middle';

interface SortableHeaderProps {
  label: ReactNode;
  sortKey: ParticipantSortKey;
  sort: ParticipantSort;
  onSortChange: (sort: ParticipantSort) => void;
  /** העמודה נשארת במקומה בגלילה אופקית של הטבלה. */
  isPinned?: boolean;
}

function SortableHeader({
  label,
  sortKey,
  sort,
  onSortChange,
  isPinned = false,
}: SortableHeaderProps) {
  const isActive = sort.key === sortKey;
  const Icon = !isActive ? ArrowUpDown : sort.direction === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      aria-sort={isActive ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cn(
        'px-1 py-1 text-start font-medium whitespace-nowrap',
        isPinned && 'sticky start-0 z-10 bg-surface-sunken',
      )}
    >
      <button
        type="button"
        onClick={() => {
          onSortChange({
            key: sortKey,
            direction: isActive && sort.direction === 'asc' ? 'desc' : 'asc',
          });
        }}
        className="inline-flex min-h-10 items-center gap-1.5 rounded-sm px-2 hover:bg-navy-100 hover:text-ink"
      >
        {label}
        <Icon
          size={14}
          className={isActive ? 'text-accent' : 'text-ink-3'}
          aria-hidden="true"
        />
      </button>
    </th>
  );
}

function Missing({ label }: { label: string }) {
  return (
    <span className="text-ink-3">
      <span aria-hidden="true">{MISSING_VALUE}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

interface ParticipantsTableProps {
  rows: readonly VisibleRow[];
  stories: readonly Story[];
  sort: ParticipantSort;
  onSortChange: (sort: ParticipantSort) => void;
  onOpen: (childId: string) => void;
  onSelectSession: (childId: string, sessionId: string) => void;
}

/** טבלת הנבדקים: שורה אחת לכל ילד/ה, עם המפגש הרלוונטי ושלושת תנאי הניסוי שלו. */
export function ParticipantsTable({
  rows,
  stories,
  sort,
  onSortChange,
  onOpen,
  onSelectSession,
}: ParticipantsTableProps) {
  const sortProps = { sort, onSortChange };

  return (
    <div
      role="region"
      aria-label="טבלת הנבדקים"
      tabIndex={0}
      className="scroll-thin relative overflow-x-auto rounded-xl border border-line bg-surface shadow-xs"
    >
      <table className="w-full min-w-[68rem] border-collapse text-[0.8125rem]">
        <thead className="border-b border-line-strong bg-surface-sunken text-ink-2">
          <tr>
            <SortableHeader label="קוד נבדק" sortKey="code" isPinned {...sortProps} />
            <SortableHeader label="גיל (חודשים)" sortKey="ageMonths" {...sortProps} />
            <SortableHeader label="מין" sortKey="sex" {...sortProps} />
            <SortableHeader label="תאריך המפגש" sortKey="sessionDate" {...sortProps} />
            <th scope="col" className={HEADER_CELL}>
              כתב מומצא
            </th>
            <th scope="col" className={HEADER_CELL}>
              עברית
            </th>
            <th scope="col" className={HEADER_CELL}>
              אנגלית
            </th>
            <SortableHeader
              label={
                <>
                  שאלון <LtrText>CDI-III</LtrText>
                </>
              }
              sortKey="questionnaire"
              {...sortProps}
            />
            <SortableHeader label="סטטוס מחקרי" sortKey="researchStatus" {...sortProps} />
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map(({ row, session: view }) => {
            const { child } = row;
            return (
              <tr
                key={child.id}
                className={cn(
                  'hover:bg-surface-hover',
                  child.archivedOn === null ? 'bg-surface' : 'bg-surface-sunken',
                )}
              >
                <th
                  scope="row"
                  // קוד הנבדק נשאר גלוי כאשר הטבלה נגללת לרוחב במסך צר.
                  className="sticky start-0 z-10 bg-inherit px-1 py-1 text-start align-middle font-medium"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onOpen(child.id);
                    }}
                    aria-label={`פתיחת פרטי הנבדק ${child.code}`}
                    className="inline-flex min-h-11 items-center gap-1 rounded px-2 font-semibold text-ink underline decoration-line-strong underline-offset-4 hover:bg-surface-hover hover:decoration-accent"
                  >
                    <LtrText mono>{child.code}</LtrText>
                    <ChevronLeft size={14} className="text-ink-3" aria-hidden="true" />
                  </button>
                </th>
                <td className={cn(BODY_CELL, 'tabular-nums')}>
                  {view?.session.ageMonths == null ? (
                    <Missing label={view ? 'הגיל לא תועד' : 'אין מפגש'} />
                  ) : (
                    <LtrText>{formatAgeMonths(view.session.ageMonths)}</LtrText>
                  )}
                </td>
                <td className={BODY_CELL}>{SEX_LABELS[child.sex]}</td>
                <td className={cn(BODY_CELL, 'whitespace-nowrap')}>
                  {!view ? (
                    <Missing label="אין מפגש" />
                  ) : row.sessions.length > 1 ? (
                    <select
                      aria-label={`בחירת מפגש להצגה עבור הנבדק ${child.code}`}
                      value={view.session.id}
                      onChange={(event) => {
                        onSelectSession(child.id, event.target.value);
                      }}
                      className="min-h-10 rounded-md border border-line-strong bg-surface ps-2 pe-7 text-sm text-ink"
                    >
                      {row.sessions.map((sessionView) => (
                        <option key={sessionView.session.id} value={sessionView.session.id}>
                          {getSessionLabel(sessionView)}
                        </option>
                      ))}
                    </select>
                  ) : view.session.experimentDate === null ? (
                    <Missing label="התאריך לא תועד" />
                  ) : (
                    <LtrText>{formatDate(view.session.experimentDate)}</LtrText>
                  )}
                </td>
                {view
                  ? view.slots.map((slot) => (
                      <td key={slot.type} className={BODY_CELL}>
                        <ConditionBadge
                          slot={slot}
                          session={view.session}
                          isRecordingMissing={view.missingRecordingTypes.includes(slot.type)}
                          stories={stories}
                        />
                      </td>
                    ))
                  : (['fictional_script', 'hebrew', 'english'] as const).map((type) => (
                      <td key={type} className={BODY_CELL}>
                        <Missing label="אין מפגש" />
                      </td>
                    ))}
                <td className={BODY_CELL}>
                  <QuestionnaireBadge questionnaire={row.questionnaire} />
                </td>
                <td className={BODY_CELL}>
                  <ResearchStatusBadge row={row} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
