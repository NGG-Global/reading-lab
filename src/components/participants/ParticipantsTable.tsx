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

const HEADER_CELL = 'px-3 py-1.5 text-start font-semibold whitespace-nowrap';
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
        'px-1 py-1 text-start font-semibold whitespace-nowrap',
        isPinned && 'sticky start-0 z-10 bg-navy-50',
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
        className="inline-flex min-h-10 items-center gap-1.5 rounded px-2 hover:bg-navy-100"
      >
        {label}
        <Icon
          size={14}
          className={isActive ? 'text-navy-900' : 'text-navy-400'}
          aria-hidden="true"
        />
      </button>
    </th>
  );
}

function Missing({ label }: { label: string }) {
  return (
    <span className="text-slate-500">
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
      className="relative overflow-x-auto rounded-lg border border-line bg-white"
    >
      <table className="w-full min-w-[68rem] border-collapse text-sm">
        <thead className="border-b border-line-strong bg-navy-50 text-navy-900">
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
                  'hover:bg-slate-50',
                  child.archivedOn === null ? 'bg-white' : 'bg-slate-50',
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
                    className="inline-flex min-h-11 items-center gap-1 rounded px-2 font-semibold text-navy-900 underline decoration-navy-200 underline-offset-4 hover:bg-navy-50 hover:decoration-navy-800"
                  >
                    <LtrText>{child.code}</LtrText>
                    <ChevronLeft size={14} className="text-navy-400" aria-hidden="true" />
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
                      className="min-h-10 rounded-md border border-line-strong bg-white ps-2 pe-7 text-sm text-navy-900"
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
