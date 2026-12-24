import { X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useCanSeeRawFiles } from '../../hooks/useCanSeeRawFiles';
import { useEyeTracking } from '../../hooks/useEyeTracking';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { StudyDataset } from '../../models';
import { eventsFileOf, rawFileRows } from '../../services/eyeTrackingSources';
import type { RawSamples } from '../../services/rawEyeTracking';
import { formatCount, formatNumber } from '../../utils/format';
import { RAW_READ_FAILURE_LABELS, RESEARCH_FILE_FAILURE_LABELS, RESEARCH_FILE_KIND_LABELS } from '../../utils/labels';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Field } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { Meter } from '../ui/Meter';
import { MissingValue } from '../ui/MissingValue';
import { SelectInput } from '../ui/SelectInput';
import { ScenePlotView } from './ScenePlotView';
import { VirtualTable } from './VirtualTable';

const CELL = 'px-3 align-middle whitespace-nowrap border-b border-line';
const HEAD = 'px-3 py-2.5 text-start font-medium whitespace-nowrap';

function numberCell(value: number | null | undefined) {
  return value === null || value === undefined || Number.isNaN(value) ? <MissingValue label="אין ערך" /> : <LtrText>{formatNumber(value)}</LtrText>;
}

function RawTable({ samples, relativeTo }: { samples: RawSamples; relativeTo: bigint | null }) {
  const isGaze = samples.kind === 'raw_gaze';
  const headings = [
    'שורה',
    isGaze ? 'זמן (ns)' : 'תחילה (ns)',
    'מתחילת ההקלטה (ms)',
    ...(isGaze ? [] : ['משך (ms)']),
    'X במצלמה (px)',
    'Y במצלמה (px)',
    'קיבוע',
    ...(isGaze ? ['המשקפיים הורכבו'] : []),
  ];
  return (
    <VirtualTable
      label="טבלת הנתונים הגולמיים"
      rowCount={samples.count}
      columnCount={headings.length}
      resetKey={samples}
      head={headings.map((heading) => (
        <th key={heading} scope="col" className={HEAD}>
          {heading}
        </th>
      ))}
      rowKey={String}
      renderRow={(index) => {
        const start = samples.startNs[index];
        const worn = samples.worn?.[index] ?? null;
        const fixation = samples.fixationIds[index] ?? '';
        return (
          <>
            <td className={CELL}>{formatNumber(index + 1)}</td>
            <td className={CELL}>
              <LtrText mono>{start === undefined ? '' : start.toString()}</LtrText>
            </td>
            <td className={CELL}>{numberCell(start === undefined || relativeTo === null ? null : Number(start - relativeTo) / 1e6)}</td>
            {isGaze ? null : <td className={CELL}>{numberCell(samples.durationMs?.[index])}</td>}
            <td className={CELL}>{numberCell(samples.sceneX[index])}</td>
            <td className={CELL}>{numberCell(samples.sceneY[index])}</td>
            <td className={CELL}>{fixation === '' ? <MissingValue label="לא חלק מקיבוע" /> : <LtrText mono>{fixation}</LtrText>}</td>
            {isGaze ? <td className={CELL}>{worn === null ? <MissingValue label="לא נמסר" /> : worn > 0 ? 'כן' : 'לא'}</td> : null}
          </>
        );
      }}
    />
  );
}

/**
 * הנתונים הגולמיים של הקלטה אחת, בפיקסלים של מצלמת הסצנה. הם אינם ממופים לספר, אינם
 * מצוירים עליו ואינם נכנסים לשום סכום.
 */
export function RawDataTab({ dataset }: { dataset: StudyDataset }) {
  const { snapshot, status } = useResearchFiles();
  const { raw, rawLoad, openRaw, cancelRaw, closeRaw, starts, loadStarts } = useEyeTracking();
  const canSeeFiles = useCanSeeRawFiles();
  const [selected, setSelected] = useState('');
  const files = useMemo(() => (snapshot === null ? [] : rawFileRows(dataset, snapshot)), [dataset, snapshot]);
  const row = files.find((entry) => entry.file.id === selected);
  return (
    <Card
      title="נתוני מבט גולמיים"
      headingId="raw-heading"
      description="דגימות המבט והקיבועים כפי שנרשמו במשקפיים, לפני המיפוי לספר. המיקום הוא בפיקסלים של מצלמת הסצנה, ולכן אינו מוצג על תמונת הספר ואינו נכלל במדידה."
    >
      <div className="space-y-4">
        {!canSeeFiles ? (
          <p className="text-sm text-ink-2">קובצי מעקב העיניים אינם זמינים לתפקיד צופה.</p>
        ) : files.length === 0 ? (
          <p className="text-sm text-ink-2">
            {status === 'ready'
              ? 'אין במאגר נתונים גולמיים. אפשר למשוך אותם מפרטי ההקלטה או להוסיף אותם במרכז הקבצים.'
              : 'רשימת הקבצים השמורים אינה זמינה.'}
          </p>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <Field label="הקלטה וסוג הנתונים" className="w-full sm:w-96">
              {(control) => (
                <SelectInput
                  {...control}
                  value={selected}
                  options={[
                    { value: '', label: 'בחירת הקלטה' },
                    ...files.map((entry) => ({
                      value: entry.file.id,
                      label: `${entry.recordingKey} · ${RESEARCH_FILE_KIND_LABELS[entry.kind]}${entry.file.rowCount === null ? '' : ` · ${formatNumber(entry.file.rowCount)} שורות`}`,
                    })),
                  ]}
                  onChange={setSelected}
                />
              )}
            </Field>
            <Button
              variant="primary"
              disabled={row === undefined || rawLoad.status === 'loading'}
              onClick={() => {
                if (row === undefined || snapshot === null) return;
                openRaw(row.file);
                const events = eventsFileOf(snapshot, row.file.recordingIds[0]);
                if (events !== null) void loadStarts([events]);
              }}
            >
              פתיחה
            </Button>
            {raw === null ? null : <Button onClick={closeRaw}>סגירה והסרה מהזיכרון</Button>}
          </div>
        )}
        {rawLoad.status === 'loading' ? (
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-48 flex-1">
              <p className="mb-1 text-xs text-ink-2">{rawLoad.share === 0 ? 'מוריד את הקובץ…' : 'קורא את הקובץ…'}</p>
              <Meter percent={rawLoad.share * 100} label="התקדמות קריאת הנתונים הגולמיים" />
            </div>
            <Button size="sm" icon={<X size={15} aria-hidden="true" />} onClick={cancelRaw}>
              ביטול
            </Button>
          </div>
        ) : null}
        {rawLoad.status === 'failed' ? (
          <p role="alert" className="text-sm text-danger-ink">
            {rawLoad.reason === null ? RESEARCH_FILE_FAILURE_LABELS[rawLoad.failure ?? 'failed'] : RAW_READ_FAILURE_LABELS[rawLoad.reason]}
          </p>
        ) : null}
        {raw === null ? null : (
          <>
            <p role="status" className="text-sm text-ink-2 tabular-nums">
              <LtrText mono>{raw.recordingKey ?? 'הקלטה שאינה מזוהה'}</LtrText> · {formatCount(raw.count, 'שורה אחת', 'שורות')}
              {raw.invalidRowCount > 0 ? ` · ${formatCount(raw.invalidRowCount, 'שורה אחת לא נקראה', 'שורות לא נקראו')} (זמן לא תקין)` : ''}
            </p>
            <ScenePlotView samples={raw} />
            <RawTable samples={raw} relativeTo={starts.get(raw.recordingRef) ?? null} />
          </>
        )}
      </div>
    </Card>
  );
}
