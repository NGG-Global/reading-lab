import { Download, FileJson } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { useCapabilities } from '../../hooks/useWorkspace';
import type { AoiFileError, AoiSet, ReferenceImage } from '../../models';
import type { AoiDraftGeometry } from '../../services/aoiEditor';
import { aoiSetExportable, buildAoiGeometryFile, MAX_AOI_FILE_BYTES, parseAoiGeometryFile } from '../../services/aoiTransfer';
import { downloadFile } from '../../utils/download';
import { readTextFile } from '../../utils/files';
import { formatNumber } from '../../utils/format';
import { AOI_FILE_ERROR_LABELS, AOI_SET_STATUS_LABELS } from '../../utils/labels';
import { Button } from '../ui/Button';

interface AoiGeometryTransferProps {
  image: ReferenceImage;
  /** הגרסה המוצגת (`null` – גרסה חדשה שטרם נשמרה). */
  set: AoiSet | null;
  /** יש בגרסה המוצגת שינויים שלא נשמרו. */
  dirty: boolean;
  /** האם מותר לפתוח טיוטה חדשה מקובץ (חוקרים, מהדורה פעילה). */
  canImport: boolean;
  /** גרסה פתוחה (טיוטה או נבדקת) של התמונה, אם יש. */
  openSet: AoiSet | null;
  onImported: (geometry: AoiDraftGeometry) => void;
}

type ImportState =
  | { status: 'idle' }
  | { status: 'error'; error: AoiFileError }
  | { status: 'ready'; geometry: AoiDraftGeometry; regions: number; resolutions: number; versionNumber: number; sourceStatus: AoiSet['status'] };

/**
 * ייצוא הגרסה השמורה כקובץ JSON וייבוא קובץ כזה כטיוטה חדשה. הייצוא כפוף להרשאת הייצוא
 * הקיימת (בשלב זה – בסביבת ההדגמה בלבד), והייבוא להרשאת העריכה. הקובץ נקרא בזיכרון
 * הדפדפן בלבד, ושום דבר אינו נשמר עד לשמירה מפורשת של הטיוטה.
 */
export function AoiGeometryTransfer({ image, set, dirty, canImport, openSet, onImported }: AoiGeometryTransferProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const { canExport } = useCapabilities();
  const [state, setState] = useState<ImportState>({ status: 'idle' });
  const exportable = set !== null && !dirty && aoiSetExportable(set);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    const read = await readTextFile(file, MAX_AOI_FILE_BYTES);
    if (inputRef.current) inputRef.current.value = '';
    if (!read.ok) {
      setState({ status: 'error', error: read.error });
      return;
    }
    const parsed = parseAoiGeometryFile(read.text, image);
    if (!parsed.ok) {
      setState({ status: 'error', error: parsed.error });
      return;
    }
    setState({
      status: 'ready',
      geometry: parsed.geometry,
      regions: parsed.geometry.regions.length,
      resolutions: parsed.geometry.resolutions.length,
      versionNumber: parsed.file.source.versionNumber,
      sourceStatus: parsed.file.source.status,
    });
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <p className="text-sm font-medium text-ink">ייצוא</p>
        {canExport ? (
          <>
            <Button
              size="sm"
              icon={<Download size={15} aria-hidden="true" />}
              disabled={!exportable}
              onClick={() => {
                if (set === null) return;
                const file = buildAoiGeometryFile(set);
                downloadFile({ filename: file.filename, mimeType: 'application/json', content: file.content });
              }}
            >
              הורדת הגרסה כקובץ JSON
            </Button>
            <p className="text-xs text-ink-2">
              {set === null || dirty
                ? 'ייצוא אפשרי לגרסה שמורה בלבד, ללא שינויים שלא נשמרו.'
                : 'הקובץ כולל גיבוב התמונה ומידותיה, האזורים בפיקסלים ובערכים מנורמלים, ההכרעות וגיבוב הגיאומטריה – ללא התמונה, שמות, קודי חוקרים או מועדים.'}
            </p>
          </>
        ) : (
          <p className="text-xs text-ink-2">ייצוא קבצים זמין בשלב זה בסביבת ההדגמה בלבד, כמו שאר הייצואים.</p>
        )}
      </div>

      <div className="space-y-1.5">
        <p className="text-sm font-medium text-ink">ייבוא כטיוטה חדשה</p>
        {!canImport ? (
          <p className="text-xs text-ink-2">ייבוא זמין לחוקרים במחקר פעיל, במהדורה שאינה בארכיון.</p>
        ) : openSet !== null ? (
          <p className="text-xs text-ink-2">
            {`לתמונה יש גרסה פתוחה (גרסה ${formatNumber(openSet.versionNumber)}). ייבוא יוצר גרסה חדשה, ולכן אפשרי רק כשאין גרסה פתוחה: יש לאשר אותה או להעביר אותה לארכיון.`}
          </p>
        ) : (
          <>
            <label
              htmlFor={inputId}
              className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-line-strong bg-surface px-3 text-[0.8125rem] font-medium text-ink shadow-xs hover:bg-surface-hover"
            >
              <FileJson size={15} aria-hidden="true" />
              בחירת קובץ JSON מהמכשיר
            </label>
            <input
              ref={inputRef}
              id={inputId}
              type="file"
              accept=".json,application/json"
              className="sr-only"
              onChange={(event) => {
                void handleFile(event.target.files?.[0]);
              }}
            />
            <p className="text-xs text-ink-2">
              הקובץ נבדק מול גרסת התמונה הזו: גיבוב ומידות זהים, גיבוב גיאומטריה תואם ומבנה תקין. הוא אינו מועלה לשום מקום.
            </p>
          </>
        )}
        {state.status === 'error' ? (
          <p role="alert" className="text-sm text-danger-ink">
            {AOI_FILE_ERROR_LABELS[state.error]}
          </p>
        ) : null}
        {state.status === 'ready' ? (
          <div role="status" className="space-y-2 rounded-md border border-line bg-surface-sunken px-3 py-2 text-sm text-ink">
            <p>
              {`הקובץ תקין ותואם את התמונה: ${formatNumber(state.regions)} אזורים, ${formatNumber(state.resolutions)} הכרעות (במקור: גרסה ${formatNumber(state.versionNumber)}, ${AOI_SET_STATUS_LABELS[state.sourceStatus]}).`}
            </p>
            <Button
              size="sm"
              variant="primary"
              disabled={openSet !== null || !canImport}
              onClick={() => {
                onImported(state.geometry);
                setState({ status: 'idle' });
              }}
            >
              פתיחה כטיוטה חדשה (טרם נשמרה)
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
