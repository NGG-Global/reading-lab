import { ChevronLeft } from 'lucide-react';
import type { RecordingGrouping, Story } from '../../models';
import type { RecordingGroup, RecordingRow, RecordingSort } from '../../services/recordingTable';
import { cn } from '../../utils/cn';
import { formatDate, formatDuration, formatNumber, MISSING_VALUE } from '../../utils/format';
import {
  AOI_ANNOTATION_LABELS,
  CONDITION_TYPE_LABELS,
  MAPPING_STATUS_LABELS,
  PRINTED_LANGUAGE_LABELS,
  PUPIL_CLOUD_LINK_LABELS,
  QUALITY_REVIEW_LABELS,
  RECORDING_AVAILABILITY_LABELS,
  CLASSIFICATION_STATUS_LABELS,
} from '../../utils/labels';
import { Badge } from '../ui/Badge';
import { LtrText } from '../ui/LtrText';
import { SortableHeader } from '../ui/SortableHeader';
import {
  AOI_TONES,
  AVAILABILITY_TONES,
  MAPPING_TONES,
  PUPIL_CLOUD_TONES,
  QUALITY_REVIEW_TONES,
} from './recordingTones';

const HEADER_CELL = 'px-3 py-1.5 text-start font-medium whitespace-nowrap';
const BODY_CELL = 'px-3 py-2 align-middle';
/** מספר העמודות שאחרי עמודת הסיווג: משך, ארבעה סטטוסים וסנכרון Pupil Cloud. */
const RECORDING_STATUS_COLUMNS = 6;
const COLUMN_COUNT = 6 + RECORDING_STATUS_COLUMNS;

function Missing({ label }: { label: string }) {
  return (
    <span className="text-ink-3">
      <span aria-hidden="true">{MISSING_VALUE}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

function storyTitle(stories: readonly Story[], storyId: string | null): string | null {
  if (storyId === null) return null;
  return stories.find((story) => story.id === storyId)?.titleHe ?? storyId;
}

/** בחירת הקלטות לפעולה קבוצתית. בלי הערך הזה הטבלה מוצגת בלי תיבות סימון. */
export interface RecordingSelection {
  selected: ReadonlySet<string>;
  onToggle: (recordingId: string, selected: boolean) => void;
}

interface RowProps {
  row: RecordingRow;
  stories: readonly Story[];
  onOpen: (recordingId: string) => void;
  selection: RecordingSelection | undefined;
}

function RecordingTableRow({ row, stories, onOpen, selection }: RowProps) {
  const story = storyTitle(stories, row.storyId);
  const isMissing = row.kind === 'missing';
  return (
    <tr className={cn('hover:bg-surface-hover', isMissing ? 'bg-surface-sunken' : 'bg-surface')}>
      <th
        scope="row"
        // קוד הנבדק נשאר גלוי כאשר הטבלה נגללת לרוחב במסך צר.
        className="sticky start-0 z-10 bg-inherit px-1 py-1 text-start align-middle font-medium"
      >
        {row.recordingId === null ? (
          <span className="inline-flex min-h-11 flex-col justify-center px-2">
            <LtrText mono className="font-semibold text-ink">
              {row.participantCode}
            </LtrText>
            <span className="text-2xs font-normal text-ink-3">מפגש {formatNumber(row.sessionSequence)}</span>
          </span>
        ) : (
          <span className="flex items-center">
          {selection === undefined ? null : (
            <label className="inline-flex min-h-11 min-w-10 cursor-pointer items-center justify-center">
              <input
                type="checkbox"
                className="size-4 accent-teal-700"
                aria-label={`בחירת ההקלטה ${row.recordingId} למשיכת נתונים`}
                checked={selection.selected.has(row.recordingId)}
                onChange={(event) => {
                  if (row.recordingId !== null) selection.onToggle(row.recordingId, event.target.checked);
                }}
              />
            </label>
          )}
          <button
            type="button"
            onClick={() => {
              if (row.recordingId !== null) onOpen(row.recordingId);
            }}
            aria-label={`פתיחת ההקלטה ${row.recordingId} של הנבדק ${row.participantCode}`}
            className="inline-flex min-h-11 items-center gap-1 rounded px-2 text-start hover:bg-surface-hover"
          >
            <span className="flex flex-col">
              <LtrText
                mono
                className="font-semibold text-ink underline decoration-line-strong underline-offset-4"
              >
                {row.participantCode}
              </LtrText>
              <LtrText mono className="text-2xs font-normal text-ink-3">
                {row.recordingId}
              </LtrText>
            </span>
            <ChevronLeft size={14} className="text-ink-3" aria-hidden="true" />
          </button>
          </span>
        )}
      </th>
      <td className={cn(BODY_CELL, 'whitespace-nowrap')}>
        {row.experimentDate === null ? (
          <Missing label="טרם קושרה הקלטה עם מועד ידוע" />
        ) : (
          <LtrText>{formatDate(row.experimentDate)}</LtrText>
        )}
      </td>
      <td className={cn(BODY_CELL, 'whitespace-nowrap tabular-nums')}>
        {row.startTime === null ? (
          <Missing label={isMissing ? 'אין הקלטה' : 'מועד ההתחלה לא ידוע'} />
        ) : (
          <span className="flex flex-col">
            <LtrText>{row.startTime}</LtrText>
            {/* תאריך ההקלטה מוצג רק כשהוא שונה מתאריך הניסוי (תאריך ההקלטה המוקדמת של המפגש). */}
            {row.startDate !== null && row.startDate !== row.experimentDate ? (
              <span className="text-2xs text-ink-3">
                <LtrText>{formatDate(row.startDate)}</LtrText>
              </span>
            ) : null}
          </span>
        )}
      </td>
      <td className={BODY_CELL}>{story ?? <Missing label="לא שויכה לתנאי" />}</td>
      <td className={cn(BODY_CELL, 'whitespace-nowrap')}>
        {row.printedLanguage === null ? (
          <Missing label="לא שויכה לתנאי" />
        ) : (
          PRINTED_LANGUAGE_LABELS[row.printedLanguage]
        )}
      </td>
      <td className={cn(BODY_CELL, 'whitespace-nowrap')}>
        {row.conditionType === null ? (
          row.classification === null ? (
            <Missing label="לא שויכה לתנאי" />
          ) : (
            <Badge tone={row.classification === 'pending' ? 'pending' : 'neutral'} dot>
              {CLASSIFICATION_STATUS_LABELS[row.classification]}
            </Badge>
          )
        ) : (
          <span className="flex flex-col gap-1">
            <span>{CONDITION_TYPE_LABELS[row.conditionType]}</span>
            {row.classification === 'pending' ? (
              <span className="text-2xs text-ink-3">טרם אומת בצפייה</span>
            ) : null}
          </span>
        )}
      </td>
      {isMissing ? (
        <td colSpan={RECORDING_STATUS_COLUMNS} className={BODY_CELL}>
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone="danger" dot>
              הקלטה צפויה חסרה
            </Badge>
            <span className="text-xs text-ink-2">
              התנאי הוצג במפגש שהתקיים ואין לו קובץ זמין
              {row.unavailableReferences > 0
                ? ` (${formatNumber(row.unavailableReferences)} הפניות לקובץ שאינו זמין)`
                : ''}
              .
              {row.unclassifiedInSession > 0
                ? ` במפגש ${formatNumber(row.unclassifiedInSession)} הקלטות שטרם סווגו – ייתכן שאחת מהן שייכת לתנאי זה.`
                : ''}
            </span>
          </span>
        </td>
      ) : (
        <>
          <td className={cn(BODY_CELL, 'tabular-nums')}>
            {row.durationSeconds === null ? (
              <Missing label="המשך אינו ידוע" />
            ) : (
              <LtrText>{formatDuration(row.durationSeconds)}</LtrText>
            )}
          </td>
          <td className={BODY_CELL}>
            {row.availability === null ? null : (
              <Badge tone={AVAILABILITY_TONES[row.availability]} dot>
                {RECORDING_AVAILABILITY_LABELS[row.availability]}
              </Badge>
            )}
          </td>
          <td className={BODY_CELL}>
            {row.qualityReview === null ? null : (
              <span className="inline-flex items-center gap-1.5">
                <Badge tone={QUALITY_REVIEW_TONES[row.qualityReview]} dot>
                  {QUALITY_REVIEW_LABELS[row.qualityReview]}
                </Badge>
                {row.qualityFlags.length > 0 ? (
                  <span className="text-2xs whitespace-nowrap text-ink-3">
                    {formatNumber(row.qualityFlags.length)} דגלים
                  </span>
                ) : null}
              </span>
            )}
          </td>
          <td className={BODY_CELL}>
            {row.mapping === null ? null : (
              <Badge tone={MAPPING_TONES[row.mapping]} dot>
                {MAPPING_STATUS_LABELS[row.mapping]}
              </Badge>
            )}
          </td>
          <td className={BODY_CELL}>
            {row.aoiAnnotation === null ? null : (
              <Badge tone={AOI_TONES[row.aoiAnnotation]} dot>
                {AOI_ANNOTATION_LABELS[row.aoiAnnotation]}
              </Badge>
            )}
          </td>
          <td className={BODY_CELL}>
            {row.pupilCloud === null ? null : (
              <Badge tone={PUPIL_CLOUD_TONES[row.pupilCloud]} dot>
                {PUPIL_CLOUD_LINK_LABELS[row.pupilCloud]}
              </Badge>
            )}
          </td>
        </>
      )}
    </tr>
  );
}

function GroupHeading({ group }: { group: RecordingGroup }) {
  const recordings = group.rows.filter((row) => row.kind === 'recording').length;
  const missing = group.rows.length - recordings;
  return (
    <tr className="border-b border-line bg-navy-50">
      <th
        scope="rowgroup"
        colSpan={COLUMN_COUNT}
        className="sticky start-0 px-3 py-2 text-start text-[0.8125rem] font-semibold text-ink"
      >
        {group.kind === 'participant' ? (
          <>
            נבדק <LtrText mono>{group.participantCode}</LtrText>
          </>
        ) : group.conditionType === null ? (
          'טרם שויכו לתנאי'
        ) : (
          CONDITION_TYPE_LABELS[group.conditionType]
        )}
        <span className="ms-2 font-normal text-ink-2">
          {formatNumber(recordings)} הקלטות
          {missing > 0 ? `, ${formatNumber(missing)} הקלטות צפויות חסרות` : ''}
        </span>
      </th>
    </tr>
  );
}

interface RecordingsTableProps {
  rows: readonly RecordingRow[];
  groups: readonly RecordingGroup[] | null;
  grouping: RecordingGrouping;
  stories: readonly Story[];
  sort: RecordingSort;
  onSortChange: (sort: RecordingSort) => void;
  onOpen: (recordingId: string) => void;
  selection?: RecordingSelection | undefined;
}

/**
 * טבלת ההקלטות: שורה לכל הפניה להקלטה. הקלטה צפויה חסרה מוצגת בשורה נפרדת,
 * ללא סטטוסים – היא אינה קובץ הקלטה.
 */
export function RecordingsTable({
  rows,
  groups,
  grouping,
  stories,
  sort,
  onSortChange,
  onOpen,
  selection,
}: RecordingsTableProps) {
  const sortProps = { sort, onSortChange };
  return (
    <div
      role="region"
      aria-label="טבלת ההקלטות"
      tabIndex={0}
      className="scroll-thin relative overflow-x-auto rounded-xl border border-line bg-surface shadow-xs"
    >
      <table className="w-full min-w-[78rem] border-collapse text-[0.8125rem]">
        <thead className="border-b border-line-strong bg-surface-sunken text-ink-2">
          <tr>
            <SortableHeader label="קוד נבדק" sortKey="participant" isPinned {...sortProps} />
            <SortableHeader label="תאריך הניסוי" sortKey="date" {...sortProps} />
            <SortableHeader label="שעת התחלה" sortKey="start" {...sortProps} />
            <th scope="col" className={HEADER_CELL}>
              ספר
            </th>
            <th scope="col" className={HEADER_CELL}>
              שפת הטקסט
            </th>
            <SortableHeader label="סיווג לתנאי" sortKey="condition" {...sortProps} />
            <SortableHeader label="משך (דקות)" sortKey="duration" {...sortProps} />
            <SortableHeader label="זמינות" sortKey="availability" {...sortProps} />
            <SortableHeader label="בקרת איכות" sortKey="qualityReview" {...sortProps} />
            <SortableHeader label="מיפוי" sortKey="mapping" {...sortProps} />
            <SortableHeader label="אזורי עניין" sortKey="aoiAnnotation" {...sortProps} />
            <SortableHeader
              label={
                <>
                  סנכרון <LtrText>Pupil Cloud</LtrText>
                </>
              }
              sortKey="pupilCloud"
              {...sortProps}
            />
          </tr>
        </thead>
        {groups === null || grouping === 'none' ? (
          <tbody className="divide-y divide-line">
            {rows.map((row) => (
              <RecordingTableRow key={row.key} row={row} stories={stories} onOpen={onOpen} selection={selection} />
            ))}
          </tbody>
        ) : (
          groups.map((group) => (
            <tbody key={group.key} className="divide-y divide-line border-b border-line-strong">
              <GroupHeading group={group} />
              {group.rows.map((row) => (
                <RecordingTableRow key={row.key} row={row} stories={stories} onOpen={onOpen} selection={selection} />
              ))}
            </tbody>
          ))
        )}
      </table>
    </div>
  );
}
