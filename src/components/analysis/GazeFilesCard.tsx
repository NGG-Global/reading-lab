import { FileUp, FlaskConical, Trash2 } from 'lucide-react';
import { useRef, useState, type RefObject } from 'react';
import { useGazeImport } from '../../hooks/useGazeImport';
import { useCapabilities } from '../../hooks/useWorkspace';
import type { GazeFileKind, StudyDataset } from '../../models';
import {
  buildDemoGazeFiles,
  DEMO_AOI_METRICS_FILENAME,
  DEMO_FIXATION_FILENAME,
} from '../../services/demoGaze';
import {
  gazeFileFromBytes,
  MAX_GAZE_FILE_BYTES,
  MAX_GAZE_ROWS,
  readGazeFile,
  type AddGazeFileOutcome,
  type GazeAnalysis,
  type GazeSourceFile,
} from '../../services/gazeImport';
import { formatCount, formatNumber } from '../../utils/format';
import { GAZE_FILE_ISSUE_LABELS, GAZE_FILE_KIND_LABELS, GAZE_READ_ISSUE_LABELS } from '../../utils/labels';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { LtrText } from '../ui/LtrText';

interface GazeFilesCardProps {
  dataset: StudyDataset;
  analysis: GazeAnalysis;
}

interface FileMessage {
  name: string;
  text: string;
  tone: 'success' | 'warning' | 'danger';
}

function messageOf(name: string, outcome: AddGazeFileOutcome): FileMessage {
  switch (outcome.status) {
    case 'added':
      return { name, text: 'נקרא ונוסף.', tone: 'success' };
    case 'duplicate_file':
      return {
        name,
        text: `תוכן זהה לקובץ שכבר נבחר (${outcome.duplicateOf.displayName}). הקובץ לא נוסף שוב.`,
        tone: 'warning',
      };
    case 'duplicate_of_export':
      return { name, text: 'תוכן זהה לקובץ של ייצוא מקורי שכבר נבחר. הקובץ לא נוסף שוב.', tone: 'warning' };
    case 'unreadable':
      return { name, text: `לא נקרא: ${GAZE_READ_ISSUE_LABELS[outcome.issue]}.`, tone: 'danger' };
    case 'too_many_files':
      return { name, text: 'נבחרו יותר מדי קבצים. הקובץ לא נוסף.', tone: 'danger' };
  }
}

/** בחירת קובצי המבט מהמכשיר. הקבצים נקראים לזיכרון הדפדפן בלבד ואינם מועלים. */
export function GazeFilesCard({ dataset, analysis }: GazeFilesCardProps) {
  const { addFile, removeFile, clear, files } = useGazeImport();
  const { canManageLocalData } = useCapabilities();
  const [messages, setMessages] = useState<FileMessage[]>([]);
  const [isReading, setIsReading] = useState(false);
  const fixationInput = useRef<HTMLInputElement>(null);
  const metricsInput = useRef<HTMLInputElement>(null);

  const readFiles = async (kind: GazeFileKind, list: readonly File[]) => {
    setIsReading(true);
    const next: FileMessage[] = [];
    for (const file of list) {
      const source = await readGazeFile(kind, file);
      next.push(messageOf(file.name, addFile(source)));
    }
    setMessages(next);
    setIsReading(false);
  };

  const loadDemo = async () => {
    setIsReading(true);
    const demo = buildDemoGazeFiles(dataset);
    const encoder = new TextEncoder();
    const sources: GazeSourceFile[] = [
      await gazeFileFromBytes('fixations', DEMO_FIXATION_FILENAME, encoder.encode(demo.fixations)),
      await gazeFileFromBytes('aoi_metrics', DEMO_AOI_METRICS_FILENAME, encoder.encode(demo.aoiMetrics)),
    ];
    setMessages(sources.map((source) => messageOf(source.displayName, addFile(source))));
    setIsReading(false);
  };

  const picker = (kind: GazeFileKind, ref: RefObject<HTMLInputElement | null>, label: string) => (
    <>
      <input
        ref={ref}
        type="file"
        multiple
        accept=".csv,text/csv"
        aria-label={label}
        className="hidden"
        onChange={(event) => {
          const list = event.target.files ? [...event.target.files] : [];
          // איפוס הערך מאפשר לבחור שוב את אותו קובץ.
          event.target.value = '';
          if (list.length > 0) void readFiles(kind, list);
        }}
      />
      <Button
        icon={<FileUp size={16} aria-hidden="true" />}
        disabled={isReading}
        onClick={() => ref.current?.click()}
      >
        {label}
      </Button>
    </>
  );

  return (
    <Card
      title="קובצי מבט במיפוי כללי"
      headingId="gaze-files-heading"
      description={`קובצי CSV בקידוד UTF-8, עד ${formatNumber(MAX_GAZE_FILE_BYTES / (1024 * 1024))}MB ועד ${formatNumber(MAX_GAZE_ROWS)} שורות לקובץ. הקבצים נקראים בזיכרון הדפדפן בלבד, אינם מועלים ואינם נשמרים; בכל ביקור חדש יש לבחור אותם שוב.`}
    >
      <div className="space-y-4">
        <p className="text-sm leading-relaxed text-ink-2">
          חלופה לייצוא המקורי: קובץ בכל מבנה, שכל עמודה בו ממופה במפורש. קובץ הקיבועים הוא מקור הזמנים היחיד. קובץ סיכומי ה-AOI משמש רק להשוואת הסכומים, ולעולם אינו
          מתווסף אליהם. קובץ שתוכנו זהה לקובץ שכבר נבחר מזוהה לפי גיבוב התוכן ואינו נוסף שוב.
        </p>
        <div className="flex flex-wrap gap-2">
          {picker('fixations', fixationInput, 'בחירת קובצי קיבועים')}
          {picker('aoi_metrics', metricsInput, 'בחירת קובצי סיכומי AOI')}
          {canManageLocalData ? (
            <Button
              variant="ghost"
              icon={<FlaskConical size={16} aria-hidden="true" />}
              disabled={isReading}
              onClick={() => void loadDemo()}
            >
              טעינת קבצים סינתטיים להדגמה
            </Button>
          ) : null}
        </div>
        {canManageLocalData ? (
          <p className="text-xs leading-relaxed text-ink-2">
            הקבצים הסינתטיים נבנים בקוד מנתוני ההדגמה, בשמות השדות של היישום. זה אינו מבנה הייצוא של
            Pupil Cloud, שטרם אומת מול קובצי הפיילוט.
          </p>
        ) : null}

        <div aria-live="polite" className="space-y-1">
          {messages.map((message, index) => (
            <p
              key={`${message.name}-${String(index)}`}
              className={
                message.tone === 'success'
                  ? 'text-sm text-success-ink'
                  : message.tone === 'warning'
                    ? 'text-sm text-warning-ink'
                    : 'text-sm text-danger-ink'
              }
            >
              <LtrText>{message.name}</LtrText>: {message.text}
            </p>
          ))}
        </div>

        {files.length > 0 ? (
          <>
            <ul className="divide-y divide-line rounded-lg border border-line">
              {analysis.files.map((file) => (
                <li key={file.sha256} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2.5">
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-medium break-all text-ink">
                      <LtrText className="whitespace-normal break-all">{file.displayName}</LtrText>
                    </p>
                    <p className="text-xs text-ink-2">
                      {GAZE_FILE_KIND_LABELS[file.kind]} · {formatCount(file.rowCount, 'שורה אחת', 'שורות')} ·
                      גיבוב <LtrText mono>{file.sha256.slice(0, 12)}</LtrText>
                    </p>
                    {file.issue !== null ? (
                      <Badge tone="danger">
                        {GAZE_FILE_ISSUE_LABELS[file.issue]}
                        {file.issueField !== null ? (
                          <>
                            {' '}
                            (<LtrText mono>{file.issueField}</LtrText>)
                          </>
                        ) : null}
                        . הקובץ אינו נקרא.
                      </Badge>
                    ) : null}
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<Trash2 size={15} aria-hidden="true" />}
                    onClick={() => {
                      removeFile(file.sha256);
                    }}
                  >
                    הסרה מהזיכרון
                  </Button>
                </li>
              ))}
            </ul>
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                clear();
                setMessages([]);
              }}
            >
              ניקוי כל קובצי המבט, המיפוי והסקירות מהזיכרון
            </Button>
          </>
        ) : (
          <p className="text-sm text-ink-2">לא נבחרו קובצי מבט בביקור זה.</p>
        )}
      </div>
    </Card>
  );
}
