import { useMemo, useState } from 'react';
import { useGazeImport } from '../../hooks/useGazeImport';
import { useReviewerCode } from '../../hooks/useWorkspace';
import type { CoordinateCheck, ImageQuadrant, StudyDataset } from '../../models';
import { COORDINATE_CHECKS, IMAGE_QUADRANTS } from '../../services/coordinateVerification';
import {
  buildFixationInspection,
  buildVerification,
  quadrantCandidates,
  verificationProblems,
  type KnownPointAnswer,
} from '../../services/fixationInspection';
import type { GazeAnalysis, PupilGroupReport } from '../../services/gazeImport';
import { imageDataUrl } from '../../utils/dataUrl';
import { formatNumber } from '../../utils/format';
import { COORDINATE_CHECK_LABELS, IMAGE_QUADRANT_LABELS, VERIFICATION_PROBLEM_LABELS } from '../../utils/labels';
import { Button } from '../ui/Button';
import { CheckboxField } from '../ui/CheckboxField';
import { LtrText } from '../ui/LtrText';
import { Modal } from '../ui/Modal';
import { EnrichmentFacts } from './EnrichmentFacts';
import { FixationCanvas } from './FixationCanvas';
import { FixationDetails } from './FixationDetails';

/** מספר הנקודות שמוצעות בכל רבע, מהארוכות לקצרות. */
const POINTS_PER_QUADRANT = 3;

const ANSWER_LABELS: readonly { value: Exclude<KnownPointAnswer, null>; label: string }[] = [
  { value: 'match', label: 'תואם' },
  { value: 'mismatch', label: 'אינו תואם' },
  { value: 'no_points', label: 'אין נקודה לבדיקה' },
];

const NO_ANSWERS: Record<ImageQuadrant, KnownPointAnswer> = {
  top_left: null,
  top_right: null,
  bottom_left: null,
  bottom_right: null,
};

/**
 * אימות הקואורדינטות של תיקיית העשרה (שלב 18B). המאמת/ת משווה קיבועים מוכרים בארבעת רבעי
 * התמונה למקום שבו הם נראים בסרטון הסצנה, ומאשר/ת חמש הצהרות. דבר אינו מסומן מראש, אי-התאמה
 * מונעת אימות, והמערכת אינה מציעה תיקון של הקואורדינטות.
 */
export function CoordinateVerificationDialog({
  dataset,
  analysis,
  report,
  folder,
  onClose,
}: {
  dataset: StudyDataset;
  analysis: GazeAnalysis;
  report: PupilGroupReport;
  folder: string;
  onClose: () => void;
}) {
  const { verifyCoordinates, activeRun } = useGazeImport();
  const reviewerCode = useReviewerCode();
  const [answers, setAnswers] = useState(NO_ANSWERS);
  const [checks, setChecks] = useState<readonly CoordinateCheck[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const inspection = useMemo(() => buildFixationInspection(dataset, analysis, report, null), [dataset, analysis, report]);
  const candidates = useMemo(() => quadrantCandidates(inspection), [inspection]);
  const image = report.group.referenceImage;
  const dataUrl = useMemo(
    () => (image?.bytes == null ? null : imageDataUrl(image.bytes, image.format === 'png' ? 'image/png' : 'image/jpeg')),
    [image],
  );
  const selected = inspection.points.find((point) => point.key === selectedKey) ?? null;
  const problems = verificationProblems(checks, answers);
  const verification = buildVerification(report, inspection.setup, checks, answers, reviewerCode);

  return (
    <Modal
      title="אימות קואורדינטות"
      description="בדיקה שהקיבועים שיובאו נמצאים על תמונת הייחוס במקום הנכון. בלי אימות אף מקטע של התיקייה אינו נספר במדידה מקומית."
      variant="full"
      onClose={onClose}
      closeLabel="סגירה בלי לאמת"
      footer={
        <>
          <p role="status" className="me-auto text-sm text-ink-2">
            {problems.map((problem) => VERIFICATION_PROBLEM_LABELS[problem]).join(' ')}
            {problems.length === 0 && verification === null ? 'התנאים למדידה מקומית אינם מתקיימים בתיקייה זו.' : null}
          </p>
          <Button onClick={onClose}>ביטול</Button>
          <Button
            variant="primary"
            disabled={verification === null}
            onClick={() => {
              if (verification === null) return;
              verifyCoordinates(report.group.id, verification);
              onClose();
            }}
          >
            אישור הקואורדינטות
          </Button>
        </>
      }
    >
      <div className="grid gap-4 lg:h-full lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="h-[50vh] min-h-80 lg:h-full">
          {inspection.widthPx === null || inspection.heightPx === null ? (
            <p className="rounded-md border border-warning-line bg-warning-soft px-3 py-2.5 text-sm text-warning-ink">
              אין בתיקייה תמונת ייחוס שניתן לקרוא את מידותיה, ולכן לא ניתן לאמת.
            </p>
          ) : (
            <FixationCanvas
              widthPx={inspection.widthPx}
              heightPx={inspection.heightPx}
              dataUrl={dataUrl}
              label={`${formatNumber(inspection.points.length)} קיבועים על תמונת הייחוס`}
              regions={inspection.aoiSet?.regions ?? []}
              points={inspection.points}
              showPath={false}
              selectedKey={selectedKey}
              onSelect={setSelectedKey}
            />
          )}
        </div>
        <div className="scroll-thin relative space-y-5 lg:overflow-y-auto lg:pe-1">
          <section aria-labelledby="verify-facts">
            <h3 id="verify-facts" className="text-sm font-semibold text-ink">
              התמונה והייצוא
            </h3>
            <EnrichmentFacts report={report} setup={inspection.setup} folder={folder} />
          </section>

          <section aria-labelledby="verify-points" className="space-y-3">
            <h3 id="verify-points" className="text-sm font-semibold text-ink">
              נקודות מוכרות
            </h3>
            <p className="text-sm leading-relaxed text-ink-2">
              בכל רבע: לבחור קיבוע, לאתר אותו בסרטון הסצנה של אותה הקלטה (לפי מזהה הקיבוע או חותמת ההתחלה), ולהשוות את
              הפרט שעליו הוא נמצא בספר לפרט שמתחתיו כאן. ההשוואה היא למקור חיצוני לתצוגה זו, ולא לרושם שהנקודות נראות
              סבירות.
            </p>
            {IMAGE_QUADRANTS.map((quadrant) => {
              const points = candidates[quadrant];
              return (
                <fieldset key={quadrant} className="space-y-2 rounded-md border border-line px-3 pb-3">
                  <legend className="px-1 text-sm font-medium text-ink">
                    {IMAGE_QUADRANT_LABELS[quadrant]} ({formatNumber(points.length)})
                  </legend>
                  {points.length === 0 ? null : (
                    <div className="flex flex-wrap gap-2">
                      {points.slice(0, POINTS_PER_QUADRANT).map((point) => (
                        <Button
                          key={point.key}
                          size="sm"
                          variant={point.key === selectedKey ? 'primary' : 'secondary'}
                          aria-label={`קיבוע ${point.record.fixationId}, מקטע ${point.record.sectionId}`}
                          title={`מקטע ${point.record.sectionId}`}
                          aria-pressed={point.key === selectedKey}
                          onClick={() => {
                            setSelectedKey(point.key);
                          }}
                        >
                          קיבוע <LtrText mono>{point.record.fixationId}</LtrText>
                        </Button>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-x-4">
                    {ANSWER_LABELS.map(({ value, label }) => (
                      <label key={value} className="flex min-h-10 cursor-pointer items-center gap-2 text-sm text-ink has-disabled:cursor-not-allowed has-disabled:text-ink-3">
                        <input
                          type="radio"
                          name={`quadrant-${quadrant}`}
                          className="size-4 accent-[var(--color-teal-700)]"
                          checked={answers[quadrant] === value}
                          disabled={value !== 'no_points' && points.length === 0}
                          onChange={() => {
                            setAnswers((current) => ({ ...current, [quadrant]: value }));
                          }}
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                </fieldset>
              );
            })}
          </section>

          <section aria-labelledby="verify-fixation" className="space-y-2">
            <h3 id="verify-fixation" className="text-sm font-semibold text-ink">
              הקיבוע הנבחר
            </h3>
            <FixationDetails
              inspection={inspection}
              points={inspection.points}
              selected={selected}
              folder={folder}
              onSelect={setSelectedKey}
            />
          </section>

          <section aria-labelledby="verify-checks">
            <h3 id="verify-checks" className="text-sm font-semibold text-ink">
              הצהרות המאמת/ת
            </h3>
            {COORDINATE_CHECKS.map((check) => (
              <CheckboxField
                key={check}
                checked={checks.includes(check)}
                onChange={(checked) => {
                  setChecks((current) =>
                    COORDINATE_CHECKS.filter((entry) => (entry === check ? checked : current.includes(entry))),
                  );
                }}
              >
                {COORDINATE_CHECK_LABELS[check]}
              </CheckboxField>
            ))}
            <p className="mt-1 text-xs leading-relaxed text-ink-2">
              האימות נרשם על שמך{reviewerCode === null ? '' : ` (${reviewerCode})`}, עם גרסת תמונת הייחוס, גיבוב התמונה
              שבייצוא ומבנה הקובץ.{' '}
              {activeRun === null
                ? 'ללא ריצה פתוחה הוא נשמר בזיכרון בלבד.'
                : `הוא יישמר בריצה ${activeRun.code} בלחיצה על "שמירה בריצה", והמועד ייקבע אז.`}
            </p>
          </section>
        </div>
      </div>
    </Modal>
  );
}
