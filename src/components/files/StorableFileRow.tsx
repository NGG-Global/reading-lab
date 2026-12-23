import type { StorableFile, StorageMatch } from '../../services/pupilStorage';
import { formatCount, formatFileSize } from '../../utils/format';
import { RESEARCH_FILE_KIND_LABELS, STORAGE_BLOCKER_LABELS } from '../../utils/labels';
import { CheckboxField } from '../ui/CheckboxField';
import { LtrText } from '../ui/LtrText';

interface StorableFileRowProps {
  file: StorableFile;
  match: StorageMatch;
  isStored: boolean;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

/** שורה של קובץ בבחירה לשמירה: סוג, גודל, הקלטות, והסיבה שבגללה אינו ניתן לשמירה. */
export function StorableFileRow({ file, match, isStored, checked, onChange }: StorableFileRowProps) {
  return (
    <li className="py-1.5">
      <CheckboxField
        checked={checked && match.blocker === null}
        disabled={match.blocker !== null || isStored}
        onChange={onChange}
        hint={
          <>
            {formatFileSize(file.byteSize)}
            {file.rowCount === null ? '' : ` · ${formatCount(file.rowCount, 'שורה אחת', 'שורות')}`}
            {file.recordingRefs.length === 0
              ? ''
              : ` · ${formatCount(match.recordingIds.length, 'הקלטה אחת במחקר', 'הקלטות במחקר')}`}
            {isStored ? ' · כבר שמור במאגר' : ''}
          </>
        }
      >
        {RESEARCH_FILE_KIND_LABELS[file.kind]}
      </CheckboxField>
      {match.blocker === null ? null : (
        <div className="ms-7 space-y-1 text-sm text-danger-ink">
          <p>{STORAGE_BLOCKER_LABELS[match.blocker]}</p>
          {match.unmatchedRefs.length > 0 ? (
            <ul className="space-y-0.5 text-xs">
              {match.unmatchedRefs.slice(0, 5).map((ref) => (
                <li key={ref}>
                  <LtrText mono className="whitespace-normal break-all">
                    {ref}
                  </LtrText>
                </li>
              ))}
              {match.unmatchedRefs.length > 5 ? <li>{`ועוד ${String(match.unmatchedRefs.length - 5)}`}</li> : null}
            </ul>
          ) : null}
        </div>
      )}
    </li>
  );
}
