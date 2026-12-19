import { useEffect, useMemo, useRef, useState } from 'react';
import { useStudyData } from '../../hooks/useStudyData';
import type {
  ColumnMapping,
  ImportFileErrorCode,
  ImportMode,
  StudyDataset,
  WriteFailureReason,
} from '../../models';
import { MAX_IMPORT_FILE_BYTES, parseCsv, type CsvTable } from '../../services/csv';
import { createEmptyDataset } from '../../services/emptyDataset';
import { suggestMapping } from '../../services/importFields';
import { buildImportPreview } from '../../services/importPlan';
import {
  buildCompletionPlan,
  buildReconciledImport,
  includesCompletion,
  type CompletionPlan,
  type ReconciledImport,
} from '../../services/importReconciliation';
import { toIsoDate } from '../../utils/dates';
import { hasFileType, readTextFile } from '../../utils/files';
import { formatCount, formatNumber } from '../../utils/format';
import { SAVE_FAILURE_MESSAGES } from '../../utils/labels';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { ConfirmStep } from './ConfirmStep';
import { FileStep } from './FileStep';
import { ImportDone } from './ImportDone';
import { MappingStep } from './MappingStep';
import { ReviewStep } from './ReviewStep';
import { WIZARD_STEP_TITLES, WizardSteps } from './WizardSteps';

type Step = 'file' | 'mapping' | 'review' | 'confirm' | 'done';

const STEP_INDEX: Record<Step, number> = { file: 0, mapping: 1, review: 2, confirm: 3, done: 4 };

const EMPTY_PLAN: CompletionPlan = {
  participants: [],
  fills: 0,
  conflicts: 0,
  unchanged: 0,
  participantsWithChanges: 0,
  participantsWithNotes: 0,
};

interface LoadedFile {
  table: CsvTable;
  mapping: ColumnMapping;
}

interface ImportWizardProps {
  /** הנתונים הקיימים, או `null` כשלא נטענו נתונים. */
  dataset: StudyDataset | null;
}

/** תיאור השינוי, כפי שהוא מוצג בביטול ובהודעות. */
function describeImport(mode: ImportMode, built: ReconciledImport): string {
  const created = `ייבוא של ${formatCount(built.createdCount, 'נבדק אחד', 'נבדקים')}`;
  const completed = `השלמת מידע ל${
    built.completedParticipants === 1
      ? 'נבדק קיים אחד'
      : `-${formatNumber(built.completedParticipants)} נבדקים קיימים`
  }`;
  if (mode === 'create') return `${created} מקובץ`;
  if (mode === 'complete') return `${completed} מקובץ`;
  return `${created} ו${completed} מקובץ`;
}

/**
 * אשף הייבוא. הקובץ נקרא ומעובד בזיכרון הדפדפן בלבד. עד לאישור בשלב האחרון
 * דבר אינו נשמר, וביטול בכל שלב משאיר את הנתונים כפי שהיו.
 *
 * אופן הייבוא נבחר בשלב הבדיקה: יצירת נבדקים חדשים (ברירת המחדל), השלמת מידע חסר
 * לנבדקים קיימים, או שניהם. ערך קיים מוחלף רק לפי בחירה מפורשת בכל התנגשות, וכל
 * עדכון נשמר מול גרסת הרשומה שהוצגה. במסד הנתונים המשותף השמירה היא פעולה אחת
 * (הכול או כלום), לאחר תצוגה מקדימה, בדיקה ואישור נוסף; אין לה ביטול.
 */
export function ImportWizard({ dataset }: ImportWizardProps) {
  const { importChanges, isBusy, actionError, lastChange, undoLastChange, storage, versions } =
    useStudyData();
  const isShared = storage === 'shared';
  const [isConfirmingShared, setIsConfirmingShared] = useState(false);
  const [saveFailure, setSaveFailure] = useState<WriteFailureReason | null>(null);
  const [step, setStep] = useState<Step>('file');
  const [loaded, setLoaded] = useState<LoadedFile | null>(null);
  const [fileError, setFileError] = useState<ImportFileErrorCode | null>(null);
  const [isReading, setIsReading] = useState(false);
  const [includeReviewRows, setIncludeReviewRows] = useState(true);
  const [mode, setMode] = useState<ImportMode>('create');
  // התנגשויות שבהן נבחר במפורש להחליף את הערך השמור. ברירת המחדל – שמירת הערך הקיים.
  const [replace, setReplace] = useState<ReadonlySet<string>>(new Set());
  const [result, setResult] = useState<{
    count: number;
    completed: number;
    mode: ImportMode;
    description: string;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // ללא נתונים טעונים הייבוא נבנה מול מערך ריק, שכולל את קטלוג ספרי המחקר.
  const base = useMemo(
    () => dataset ?? createEmptyDataset(toIsoDate(new Date()), 'imported'),
    [dataset],
  );
  const preview = useMemo(
    () =>
      loaded && (step === 'review' || step === 'confirm')
        ? buildImportPreview(base, loaded.table, loaded.mapping)
        : null,
    [base, loaded, step],
  );
  // התוכנית מחושבת מאותה תמונת מצב שממנה נלקחות הגרסאות בשמירה.
  const plan = useMemo(() => (preview ? buildCompletionPlan(base, preview) : null), [base, preview]);

  // במעבר בין שלבים המיקוד עובר לכותרת השלב, כדי שקורא מסך יכריז עליה.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef(step);
  useEffect(() => {
    if (previousStep.current !== step) {
      previousStep.current = step;
      headingRef.current?.focus();
    }
  }, [step]);

  const reset = (message: string | null) => {
    setStep('file');
    setSaveFailure(null);
    setLoaded(null);
    setFileError(null);
    setIncludeReviewRows(true);
    setMode('create');
    setReplace(new Set());
    setResult(null);
    setNotice(message);
  };

  const cancel = () => {
    reset('הייבוא בוטל. הנתונים לא השתנו.');
  };

  const handleFile = async (file: File) => {
    setNotice(null);
    setFileError(null);
    if (!hasFileType(file, '.csv', ['text/csv'])) {
      setFileError('not_csv');
      return;
    }
    setIsReading(true);
    const read = await readTextFile(file, MAX_IMPORT_FILE_BYTES);
    setIsReading(false);
    if (!read.ok) {
      setFileError(read.error);
      return;
    }
    const parsed = parseCsv(read.text);
    if (!parsed.ok) {
      setFileError(parsed.error);
      return;
    }
    setLoaded({ table: parsed.table, mapping: suggestMapping(parsed.table.headers) });
    setStep('mapping');
  };

  const confirm = async () => {
    if (!preview || !plan) return;
    setSaveFailure(null);
    let built: ReconciledImport;
    try {
      built = buildReconciledImport(base, preview, plan, {
        includeReviewRows,
        mode,
        replace,
        versions,
      });
    } catch {
      // רשומה לעדכון ללא גרסה ידועה: התצוגה אינה תואמת את הנתונים, ודבר אינו נשלח.
      setSaveFailure('conflict');
      return;
    }
    const description = describeImport(mode, built);
    const outcome = await importChanges(built.changes, description);
    if (outcome.ok) {
      setResult({
        count: built.createdCount,
        completed: built.completedParticipants,
        mode,
        description,
      });
      setLoaded(null);
      setReplace(new Set());
      setStep('done');
    } else if (outcome.reason === 'conflict' && includesCompletion(mode)) {
      // רשומה השתנתה מאז שנטענה: דבר לא נשמר. הנתונים העדכניים נטענו, ההשלמות
      // מחושבות מחדש מולם, ובחירות ההחלפה מתאפסות כדי שייבחרו שוב מול הערכים העדכניים.
      setReplace(new Set());
      setStep('review');
      setNotice(
        'נבדק/ת או מפגש השתנו מאז שהנתונים נטענו, ולכן דבר לא נשמר. התצוגה עודכנה לפי הגרסה השמורה ובחירות ההחלפה אופסו; יש לבדוק שוב לפני השמירה.',
      );
    } else if (outcome.reason !== 'busy') {
      // הקובץ והבחירות נשמרים; אפשר לנסות שוב. כפילות טוענת את הנתונים מחדש,
      // והתצוגה המקדימה מחושבת מחדש מולם.
      setSaveFailure(outcome.reason);
    }
  };

  const stepTitle = step === 'done' ? 'הייבוא הושלם' : WIZARD_STEP_TITLES[STEP_INDEX[step]];

  return (
    <div className="space-y-5">
      <WizardSteps current={STEP_INDEX[step]} />

      <h3
        ref={headingRef}
        tabIndex={-1}
        className="text-base font-semibold text-ink focus:outline-none"
      >
        {step === 'done' ? stepTitle : `שלב ${String(STEP_INDEX[step] + 1)} מתוך 4: ${stepTitle}`}
      </h3>

      {notice ? (
        <p role="status" className="text-sm text-ink-2">
          {notice}
        </p>
      ) : null}

      {step === 'file' ? (
        <FileStep
          onFile={(file) => {
            void handleFile(file);
          }}
          error={fileError}
          isReading={isReading}
        />
      ) : null}

      {step === 'mapping' && loaded ? (
        <MappingStep
          headers={loaded.table.headers}
          rowCount={loaded.table.rows.length}
          mapping={loaded.mapping}
          onChange={(mapping) => {
            setLoaded({ ...loaded, mapping });
          }}
          onCancel={cancel}
          onBack={() => {
            reset(null);
          }}
          onNext={() => {
            setStep('review');
          }}
        />
      ) : null}

      {step === 'review' && preview ? (
        <ReviewStep
          preview={preview}
          stories={base.stories}
          mode={mode}
          onModeChange={setMode}
          plan={plan ?? EMPTY_PLAN}
          replace={replace}
          onReplaceChange={(key, shouldReplace) => {
            setReplace((current) => {
              const next = new Set(current);
              if (shouldReplace) next.add(key);
              else next.delete(key);
              return next;
            });
          }}
          onCancel={cancel}
          onBack={() => {
            setStep('mapping');
          }}
          onNext={() => {
            setStep('confirm');
          }}
        />
      ) : null}

      {step === 'confirm' && preview ? (
        <ConfirmStep
          preview={preview}
          stories={base.stories}
          mode={mode}
          plan={plan ?? EMPTY_PLAN}
          replace={replace}
          includeReviewRows={includeReviewRows}
          onIncludeReviewRowsChange={setIncludeReviewRows}
          isBusy={isBusy}
          isShared={isShared}
          error={saveFailure ? SAVE_FAILURE_MESSAGES[saveFailure] : actionError}
          onCancel={cancel}
          onBack={() => {
            setStep('review');
          }}
          onConfirm={() => {
            if (isShared) {
              setIsConfirmingShared(true);
            } else {
              void confirm();
            }
          }}
        />
      ) : null}

      {isConfirmingShared && preview ? (
        <ConfirmDialog
          title="ייבוא למסד הנתונים המשותף"
          confirmLabel="ייבוא למסד הנתונים"
          onCancel={() => {
            setIsConfirmingShared(false);
          }}
          onConfirm={() => {
            setIsConfirmingShared(false);
            void confirm();
          }}
        >
          {includesCompletion(mode)
            ? 'הרשומות החדשות וההשלמות שפורטו יישמרו במסד הנתונים של המחקר ויוצגו לכל חברי הצוות. ערך קיים מוחלף רק במקום שבו נבחר במפורש, וכל עדכון נשמר רק אם הרשומה לא השתנתה מאז שנטענה; אם רשומה אחת נדחית, דבר אינו נשמר. לשמירה זו אין ביטול. יש לוודא שהקובץ מכיל נתונים סינתטיים בלבד.'
            : 'הרשומות החדשות יישמרו במסד הנתונים של המחקר ויוצגו לכל חברי הצוות. הייבוא יוצר רשומות חדשות בלבד ואינו משנה רשומות קיימות; אם רשומה אחת נדחית, דבר אינו נשמר. לייבוא זה אין ביטול, והרשומות אינן נמחקות לאחר שנשמרו. יש לוודא שהקובץ מכיל נתונים סינתטיים בלבד.'}
        </ConfirmDialog>
      ) : null}

      {step === 'done' && result ? (
        <ImportDone
          importedCount={result.count}
          completedCount={result.completed}
          mode={result.mode}
          isShared={isShared}
          canUndo={!isShared && lastChange === result.description}
          isBusy={isBusy}
          onUndo={() => {
            void undoLastChange().then(() => {
              reset('הייבוא בוטל. הנתונים חזרו למצבם הקודם.');
            });
          }}
          onRestart={() => {
            reset(null);
          }}
        />
      ) : null}
    </div>
  );
}
