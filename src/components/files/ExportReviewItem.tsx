import type { StudyDataset } from '../../models';
import type { ReviewedExport } from '../../services/enrichmentImport';
import { formatCount, formatDateTime, formatFileSize } from '../../utils/format';
import { RESEARCH_FILE_KIND_LABELS, STORAGE_BLOCKER_LABELS } from '../../utils/labels';
import { pupilGroupName, storedExportName } from '../analysis/pupilGroupName';
import { Badge } from '../ui/Badge';
import { CheckboxField } from '../ui/CheckboxField';
import { Field } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { SelectInput } from '../ui/SelectInput';
import { fileBookTitle } from './fileText';
import { referenceChoiceLabel } from './referenceChoiceLabel';

const SEPARATE_EXPORT = 'separate';

interface ExportReviewItemProps {
  dataset: StudyDataset;
  review: ReviewedExport;
  selected: boolean;
  replaces: string;
  disabled: boolean;
  onSelect: (selected: boolean) => void;
  onReplaces: (value: string) => void;
}

/** ייצוא אחד בסקירה המרוכזת: הקבצים, ההקלטות, תמונת הייחוס ומה חוסם את השמירה. */
export function ExportReviewItem({ dataset, review, selected, replaces, disabled, onSelect, onReplaces }: ExportReviewItemProps) {
  const { group, files, recordings, blocker, stored, candidates, imageMatches } = review;
  const [match] = imageMatches;
  const refs = files.find((entry) => entry.file.kind === 'mapped_fixations')?.match.unmatchedRefs ?? [];
  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <CheckboxField checked={selected} disabled={disabled || blocker !== null || stored !== null} onChange={onSelect}>
          {pupilGroupName(group)}
        </CheckboxField>
        {stored !== null ? (
          <Badge tone="success">כבר שמור במאגר</Badge>
        ) : blocker !== null ? (
          <Badge tone="danger">לא ניתן לשמירה</Badge>
        ) : (
          <Badge tone="info">מוכן לשמירה</Badge>
        )}
      </div>
      <div className="ms-7 space-y-2 text-sm">
        {blocker === null ? null : (
          <div className="text-danger-ink">
            <p>
              {blocker === 'fixations_missing'
                ? 'לא זוהה קובץ קיבועים ממופים תקין לפי הכותרות המתועדות. בלעדיו אי אפשר לפתוח את הייצוא לחישוב.'
                : STORAGE_BLOCKER_LABELS[blocker]}
            </p>
            {refs.slice(0, 5).map((ref) => (
              <LtrText key={ref} mono className="block text-xs whitespace-normal break-all">
                {ref}
              </LtrText>
            ))}
            {refs.length > 5 ? <p className="text-xs">{`ועוד ${String(refs.length - 5)}`}</p> : null}
          </div>
        )}
        <ul className="text-ink-2">
          {files.map(({ file, match: fileMatch, isStored }) => (
            <li key={file.kind + file.sha256}>
              {RESEARCH_FILE_KIND_LABELS[file.kind]} · {formatFileSize(file.byteSize)}
              {isStored ? ' · כבר שמור' : ''}
              {fileMatch.blocker !== null && blocker === null ? (
                <span className="text-warning-ink">{` · לא יישמר: ${STORAGE_BLOCKER_LABELS[fileMatch.blocker]}`}</span>
              ) : null}
            </li>
          ))}
        </ul>
        {recordings.length === 0 ? null : (
          <p>
            {recordings.map(({ recording, participantCode, book }, index) => (
              <span key={recording.id}>
                {index > 0 ? '; ' : ''}
                <LtrText mono className="font-medium text-ink">
                  {participantCode ?? '–'}
                </LtrText>{' '}
                {book === null ? '(ממתינה לסיווג ספר)' : fileBookTitle(book, dataset.stories)}
              </span>
            ))}
          </p>
        )}
        <p className="text-ink-2">
          {!review.hasImage
            ? 'אין בייצוא תמונת ייחוס, ולכן לא יהיה אפשר לאמת את הקואורדינטות שלו.'
            : imageMatches.length === 1 && match !== undefined
              ? `תמונת הייחוס זהה בתוכנה ל-${referenceChoiceLabel(match)}.`
              : imageMatches.length > 1
                ? `תמונת הייחוס זהה בתוכנה ל-${formatCount(imageMatches.length, 'תמונה אחת', 'תמונות')} בספרייה. השיוך ייבחר ידנית.`
                : 'תמונת הייחוס אינה זהה בתוכנה לתמונה בספרייה. השיוך ייבחר ידנית לאחר השמירה.'}
        </p>
        {review.hasGaze ? (
          <p className="text-xs text-ink-2">
            קובץ המבט הממופה (הגדול ביותר) אינו נקרא ואינו נשמר כאן. אפשר להוסיף אותו מעמוד הניתוח.
          </p>
        ) : null}
        {selected && candidates.length > 0 ? (
          <Field
            label="היחס לייצוא שמור של אותן הקלטות"
            hint="החלפה מבטלת את תוקף האישורים שניתנו על הייצוא הקודם עד לאישור מחדש. דבר אינו נמחק."
          >
            {(control) => (
              <SelectInput
                {...control}
                value={replaces}
                options={[
                  { value: '', label: 'יש לבחור' },
                  { value: SEPARATE_EXPORT, label: 'ייצוא נפרד (למשל תמונה אחרת)' },
                  ...candidates.map((entry) => ({
                    value: entry.id,
                    label: `מחליף את ${storedExportName(entry.groupSha256)} (${formatDateTime(entry.storedAt)})`,
                  })),
                ]}
                onChange={onReplaces}
              />
            )}
          </Field>
        ) : null}
      </div>
    </li>
  );
}
