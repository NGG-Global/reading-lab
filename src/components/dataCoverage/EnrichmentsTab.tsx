import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useCoverageView, type CoverageState } from '../../hooks/useCoverage';
import { useOpenForMeasurement } from '../../hooks/useOpenForMeasurement';
import { useCanEdit } from '../../hooks/useWorkspace';
import { participatingRows } from '../../services/coverage';
import { EMPTY_COVERAGE_FILTERS } from '../../services/coverageQuery';
import type { EnrichmentApproval } from '../../services/enrichmentInventory';
import { missingEnrichmentTargets, parseEnrichmentName } from '../../services/enrichmentNames';
import { coverageLanguageLabel, ENRICHMENT_APPROVAL_LABELS, storyLabel } from '../../utils/coverageLabels';
import { formatCount, formatNumber } from '../../utils/format';
import { EnrichmentImportCard } from '../files/EnrichmentImportCard';
import { OpenedExports } from '../files/OpenedExports';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { EmptyState } from '../ui/EmptyState';
import { Field } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { SelectInput } from '../ui/SelectInput';
import { AliasEditor } from './AliasEditor';
import { InventoryTable } from './InventoryTable';

const APPROVALS = ['', 'pending', 'needs_review', 'partial', 'approved', 'rejected', 'unknown'] as const satisfies readonly (EnrichmentApproval | '')[];
const NO_MATCH = 'none';

/** ייבוא, רשימת הייצואים, והכפולות שהוצגו ואין להן העשרה. */
export function EnrichmentsTab({ state }: { state: CoverageState }) {
  const { dataset, inventory, registry, snapshot, model } = state;
  const { aliases, setFilters, setTab } = useCoverageView();
  const canEdit = useCanEdit();
  const navigate = useNavigate();
  const { openForMeasurement, busy, opened } = useOpenForMeasurement();
  const [approval, setApproval] = useState<EnrichmentApproval | ''>('');
  const [place, setPlace] = useState('');
  const missing = useMemo(() => missingEnrichmentTargets(participatingRows(model.rows), aliases), [model.rows, aliases]);
  const rows = inventory.filter(
    (row) =>
      (approval === '' || row.approval === approval) &&
      (place === '' || (place === NO_MATCH ? row.place === null : row.place?.editionId === place)),
  );
  const nameHint = (name: string) => {
    const suggestion = parseEnrichmentName(name, aliases);
    if (suggestion === null) return null;
    const row = model.rows.find((entry) => entry.storyId === suggestion.storyId && entry.language === suggestion.language);
    // המספר בשם הוא המספר המחקרי. בלי מבנה מחקרי הוא מושווה למקום, ודפי בטנה מזיזים אותו.
    const note =
      row === undefined
        ? ''
        : row.numbering === 'position'
          ? ' (לפי המקום, טרם הוגדר מספור מחקרי)'
          : row.cells.some((cell) => cell.ordinal === suggestion.ordinal)
            ? ''
            : ' (המספר אינו קיים במבנה המחקרי)';
    return `${storyLabel(suggestion.storyId, dataset.stories)}, ${coverageLanguageLabel(suggestion.language)}, כפולה ${formatNumber(suggestion.ordinal)}${note}`;
  };
  return (
    <div className="space-y-5">
      <Card
        title="ייצואים של העשרות"
        headingId="coverage-inventory-heading"
        description="שורה לכל ייצוא, לפי תוכנו. ייצוא חדש אינו מחליף מדידה שאושרה: גרסה שהוחלפה ואישור שאינו עדכני מסומנים, וההחלטה נשארת בידי החוקר/ת."
      >
        {registry === 'denied' ? (
          <p className="text-sm text-ink-2">לתפקיד צופה אין גישה לייצואים השמורים. מוצגים רק ייצואים שהריצה הפתוחה נשענת עליהם.</p>
        ) : registry === 'ready' ? null : (
          <p className="text-sm text-ink-2">רשימת הייצואים השמורים אינה זמינה כרגע, ולכן הרשימה חלקית.</p>
        )}
        {inventory.length === 0 ? (
          <EmptyState
            compact
            title="אין ייצואים להצגה"
            description={registry === 'ready' ? 'ייצוא שיישמר במאגר, או שייפתח בעמוד ההכנה לניתוח, יופיע כאן.' : 'מצב ההעשרות אינו ידוע. היעדר רשימה אינו אומר שאין העשרות.'}
          />
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-3">
              <Field label="ספר" className="w-64">
                {(control) => (
                  <SelectInput
                    {...control}
                    value={place}
                    options={[
                      { value: '', label: 'כל הספרים' },
                      ...dataset.stimulusEditions
                        .filter((edition) => edition.archivedOn === null)
                        .map((edition) => ({
                          value: edition.id,
                          label:
                            edition.printedLanguage === 'fictional_script'
                              ? `הספר בכתב המומצא · ${edition.editionCode}`
                              : `${storyLabel(edition.storyId, dataset.stories)} · ${coverageLanguageLabel(edition.printedLanguage)} · ${edition.editionCode}`,
                        })),
                      { value: NO_MATCH, label: 'טרם שויכו לכפולה' },
                    ]}
                    onChange={setPlace}
                  />
                )}
              </Field>
              <Field label="מצב האישור" className="w-48">
                {(control) => (
                  <SelectInput
                    {...control}
                    value={approval}
                    options={APPROVALS.map((value) => ({ value, label: value === '' ? 'כל המצבים' : ENRICHMENT_APPROVAL_LABELS[value] }))}
                    onChange={setApproval}
                  />
                )}
              </Field>
              <p role="status" className="self-end pb-3 text-sm text-ink-2">
                {`מוצגים ${formatCount(rows.length, 'ייצוא אחד', 'ייצואים')}`}
              </p>
            </div>
            <OpenedExports opened={opened} busy={busy} />
            {rows.length === 0 ? (
              <p className="text-sm text-ink-2">אין ייצואים שמתאימים לסינון.</p>
            ) : (
              <InventoryTable
                dataset={dataset}
                rows={rows}
                isBusy={busy}
                onReview={(enrichment) => {
                  if (enrichment === null) void navigate('/analysis');
                  else void openForMeasurement(enrichment, null);
                }}
              />
            )}
          </div>
        )}
      </Card>
      <Card
        title="כפולות שהוצגו ואין להן העשרה"
        headingId="coverage-missing-heading"
        description="רשימת עבודה ל-Pupil Cloud, מרוכזת לכל הנבדקים. כפולה שלא נקבע אם הוצגה אינה מופיעה כאן."
      >
        {registry !== 'ready' ? (
          <p className="text-sm text-ink-2">בלי רשימת הייצואים אי אפשר לדעת אילו העשרות חסרות.</p>
        ) : missing.length === 0 ? (
          <p className="text-sm text-ink-2">
            {model.rows.some((row) => row.metrics.unknown > 0)
              ? 'לא נמצאו כפולות שתועד שהוצגו ואין להן העשרה. יש כפולות שטרם נקבע אם הוצגו.'
              : 'לכל הכפולות שתועד שהוצגו יש העשרה.'}
          </p>
        ) : (
          <>
            <ul className="scroll-thin relative max-h-96 divide-y divide-line overflow-y-auto border-y border-line" aria-label="העשרות חסרות">
              {missing.map((target) => (
                <li key={target.key} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
                  <span className="text-ink">
                    {`${storyLabel(target.storyId, dataset.stories)} · ${coverageLanguageLabel(target.language)} · כפולה ${formatNumber(target.ordinal)}`}
                    {target.suggestedName === null ? null : (
                      <span className="text-ink-2">
                        {' · שם מומלץ '}
                        <LtrText mono>{target.suggestedName}</LtrText>
                      </span>
                    )}
                  </span>
                  <span className="text-ink-2">
                    {'נבדקים: '}
                    <LtrText mono>{target.participantCodes.join(', ')}</LtrText>
                  </span>
                </li>
              ))}
            </ul>
            <Button
              size="sm"
              className="mt-3"
              onClick={() => {
                setFilters({ ...EMPTY_COVERAGE_FILTERS, statuses: ['missing_enrichment'] });
                setTab('matrix');
              }}
            >
              הצגה במטריצה
            </Button>
          </>
        )}
      </Card>
      <p className="text-sm text-ink-2">
        איסוף מרוכז, החלטות ואישור תמונות ייחוס נמצאים בעמוד{' '}
        <Link to="/enrichments" className="text-accent-ink underline underline-offset-2">
          ניהול העשרות
        </Link>
        .
      </p>
      {snapshot !== null ? <EnrichmentImportCard dataset={dataset} snapshot={snapshot} nameHint={nameHint} /> : null}
      {canEdit ? (
        <p className="text-sm text-ink-2">
          אפשר גם לעבוד בלי מאגר ובלי חיבור לענן: פתיחת קובץ ZIP מהמכשיר{' '}
          <Link to="/analysis" className="text-accent-ink underline underline-offset-2">
            בעמוד ההכנה לניתוח
          </Link>
          . הנתונים יופיעו כאן כל עוד הייצוא פתוח.
        </p>
      ) : null}
      <Card title="שמות ההעשרות" headingId="coverage-aliases-heading">
        <AliasEditor stories={dataset.stories} />
      </Card>
    </div>
  );
}
