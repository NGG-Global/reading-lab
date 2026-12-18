import { FileDown, FileUp } from 'lucide-react';
import { useRef, useState, type DragEvent } from 'react';
import type { ImportFileErrorCode } from '../../models';
import { buildImportTemplate } from '../../services/importTemplate';
import { cn } from '../../utils/cn';
import { downloadFile } from '../../utils/download';
import { IMPORT_FIELD_LABELS, IMPORT_FILE_ERROR_LABELS } from '../../utils/labels';
import { Button } from '../ui/Button';

interface FileStepProps {
  onFile: (file: File) => void;
  error: ImportFileErrorCode | null;
  isReading: boolean;
}

/** שלב 1: בחירת קובץ CSV בגרירה או בחלון הבחירה של הדפדפן. הקובץ נקרא בדפדפן בלבד. */
export function FileStep({ onFile, error, isReading }: FileStepProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files[0];
    if (file && !isReading) onFile(file);
  };

  return (
    <div className="space-y-4">
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => {
          setIsDragging(false);
        }}
        onDrop={handleDrop}
        className={cn(
          'flex flex-col items-center rounded-lg border-2 border-dashed px-4 py-8 text-center',
          isDragging ? 'border-navy-600 bg-navy-50' : 'border-line-strong bg-canvas',
        )}
      >
        <FileUp size={28} className="text-navy-600" aria-hidden="true" />
        <p className="mt-3 text-sm font-medium text-navy-900">
          אפשר לגרור לכאן קובץ CSV, או לבחור קובץ מהמכשיר
        </p>
        <p className="mt-1 max-w-xl text-sm text-slate-600">
          קובץ בקידוד UTF-8, עד 2MB. הקובץ נקרא בזיכרון הדפדפן בלבד, ואינו נשלח לשרת.
        </p>
        <input
          ref={inputRef}
          type="file"
          accept=".csv,text/csv"
          aria-label="קובץ CSV לייבוא"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            // איפוס הערך מאפשר לבחור שוב את אותו קובץ לאחר תיקון.
            event.target.value = '';
            if (file) onFile(file);
          }}
        />
        <Button
          variant="primary"
          className="mt-4"
          disabled={isReading}
          icon={<FileUp size={16} aria-hidden="true" />}
          onClick={() => inputRef.current?.click()}
        >
          {isReading ? 'קורא את הקובץ…' : 'בחירת קובץ'}
        </Button>
      </div>

      {error ? (
        <p role="alert" className="text-sm text-red-700">
          {IMPORT_FILE_ERROR_LABELS[error]}
        </p>
      ) : null}

      <div className="rounded-lg border border-line bg-white px-4 py-3">
        <p className="text-sm font-medium text-navy-900">העמודות שהמערכת קוראת</p>
        <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-700">
          {Object.values(IMPORT_FIELD_LABELS).map((label) => (
            <li key={label}>{label}</li>
          ))}
        </ul>
        <p className="mt-2 text-sm text-slate-600">
          כל עמודה אחרת – הערות, שמות, פרטי קשר, שם החוקר/ת – אינה נקראת, אינה מוצגת ואינה נשמרת.
        </p>
        <Button
          className="mt-3"
          icon={<FileDown size={16} aria-hidden="true" />}
          onClick={() => {
            downloadFile(buildImportTemplate());
          }}
        >
          הורדת תבנית CSV לדוגמה
        </Button>
      </div>
    </div>
  );
}
