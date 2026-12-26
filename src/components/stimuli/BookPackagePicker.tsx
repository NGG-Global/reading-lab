import { FileArchive, FolderOpen, Trash2 } from 'lucide-react';
import { useId, useState, type ChangeEvent } from 'react';
import { MAX_PACKAGE_ARCHIVES, type BookPackageInput, type PickedFile } from '../../services/bookPackageReader';
import { formatFileSize, formatNumber } from '../../utils/format';
import { DIRECTORY_PICKER_PROPS, PICKER_CLASS } from '../../utils/pickedFiles';
import { Button } from '../ui/Button';
import { ChoiceGroup } from '../ui/ChoiceGroup';
import { LtrText } from '../ui/LtrText';

export interface PickedPackage {
  /** שם הקובץ או התיקייה, להצגה בלבד. אינו נשמר ואינו נשלח. */
  label: string;
  input: BookPackageInput;
}

type PickMode = 'zip' | 'parts' | 'folder';

function pickedFile(file: File): PickedFile {
  return { name: file.name, size: file.size, read: async () => new Uint8Array(await file.arrayBuffer()) };
}

/**
 * בחירת ספרים מהמכשיר: קובצי ZIP שכל אחד מהם ספר, כמה קבצים של ספר אחד, או תיקייה. שיוך
 * של כמה קבצים לספר אחד נעשה רק בבחירה מפורשת; הבחירה אינה מעלה דבר.
 */
export function BookPackagePicker({
  single,
  disabled,
  onPicked,
}: {
  /** ספר אחד בלבד (מהדורה קיימת). */
  single: boolean;
  disabled: boolean;
  onPicked: (packages: PickedPackage[]) => void;
}) {
  const inputId = useId();
  const [mode, setMode] = useState<PickMode>('zip');
  const [parts, setParts] = useState<PickedFile[]>([]);

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    if (files.length === 0) return;
    if (mode === 'folder') {
      onPicked([
        {
          label: files[0]?.webkitRelativePath.split('/')[0] ?? '',
          input: {
            source: 'folder',
            files: files.map((file) => ({
              relativePath: file.webkitRelativePath || file.name,
              size: file.size,
              read: async () => new Uint8Array(await file.arrayBuffer()),
            })),
          },
        },
      ]);
    } else if (mode === 'parts') {
      setParts((current) => [...current, ...files.map(pickedFile)].slice(0, MAX_PACKAGE_ARCHIVES));
    } else {
      onPicked(files.map((file) => ({ label: file.name, input: { source: 'single_zip', files: [pickedFile(file)] } })));
    }
  };

  return (
    <div className="space-y-3">
      <ChoiceGroup<PickMode>
        legend="מה בוחרים?"
        name={`${inputId}-mode`}
        value={mode}
        columns="sm:grid-cols-3"
        onChange={(next) => {
          setMode(next);
          setParts([]);
        }}
        options={[
          single
            ? { value: 'zip', label: 'קובץ ZIP אחד' }
            : { value: 'zip', label: 'קובצי ZIP', hint: 'כל קובץ הוא ספר נפרד' },
          { value: 'parts', label: 'ספר אחד בכמה קבצים', hint: 'למשל ספר שחולק לשני קובצי ZIP' },
          { value: 'folder', label: 'תיקייה', hint: 'קובץ שכבר נפרס במכשיר' },
        ]}
      />
      <label htmlFor={inputId} className={PICKER_CLASS}>
        {mode === 'folder' ? <FolderOpen size={16} aria-hidden="true" /> : <FileArchive size={16} aria-hidden="true" />}
        {mode === 'folder' ? 'בחירת תיקיית הספר' : mode === 'parts' ? 'הוספת חלקים של הספר' : single ? 'בחירת קובץ הספר' : 'בחירת קובצי ספרים'}
        <input
          key={mode}
          id={inputId}
          type="file"
          multiple={mode === 'folder' || mode === 'parts' || !single}
          {...(mode === 'folder' ? DIRECTORY_PICKER_PROPS : { accept: '.zip,application/zip' })}
          disabled={disabled}
          className="sr-only"
          onChange={handleChange}
        />
      </label>
      {mode === 'parts' && parts.length > 0 ? (
        <div className="space-y-2 rounded-md border border-line bg-surface-sunken p-3">
          <p className="text-sm font-medium text-ink">חלקים של אותו ספר</p>
          <ul className="space-y-1">
            {parts.map((part, index) => (
              <li key={`${part.name}-${String(index)}`} className="flex items-center justify-between gap-2 text-sm text-ink">
                <span className="min-w-0 truncate">
                  <LtrText>{part.name}</LtrText>
                  <span className="text-ink-2">{` · ${formatFileSize(part.size)}`}</span>
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`הסרת חלק ${formatNumber(index + 1)}`}
                  icon={<Trash2 size={15} aria-hidden="true" />}
                  onClick={() => {
                    setParts(parts.filter((_, position) => position !== index));
                  }}
                >
                  הסרה
                </Button>
              </li>
            ))}
          </ul>
          <Button
            variant="primary"
            disabled={disabled || parts.length < 2}
            onClick={() => {
              onPicked([{ label: parts.map((part) => part.name).join(' + '), input: { source: 'complementary_zips', files: parts } }]);
              setParts([]);
            }}
          >
            אלה חלקים של אותו ספר – בדיקה יחד
          </Button>
          {parts.length < 2 ? <p className="text-xs text-ink-2">יש להוסיף לפחות שני חלקים.</p> : null}
        </div>
      ) : null}
      <p className="text-xs leading-relaxed text-ink-2">
        בספר צריכים להיות <LtrText mono>index.csv</LtrText> ותיקיית <LtrText mono>References</LtrText> עם קובצי PNG. הבחירה והבדיקה
        נעשות בדפדפן; דבר אינו מועלה לפני אישור.
      </p>
    </div>
  );
}
