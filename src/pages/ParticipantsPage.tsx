import { useMemo, useState } from 'react';
import { DataStatusGate } from '../components/DataStatusGate';
import { PageIntro } from '../components/PageIntro';
import { SyntheticDataNotice } from '../components/SyntheticDataNotice';
import { Badge, type BadgeTone } from '../components/ui/Badge';
import { LtrText } from '../components/ui/LtrText';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import type { ParticipantStatus, StudyDataset } from '../models';
import {
  buildParticipantRows,
  filterParticipantRows,
  type ParticipantRoleFilter,
} from '../services/participantOverview';
import { formatAgeMonths, formatDate, formatNumber, MISSING_VALUE } from '../utils/format';
import {
  PARTICIPANT_ROLE_LABELS,
  PARTICIPANT_STATUS_LABELS,
  SEX_LABELS,
} from '../utils/labels';

const ROLE_FILTER_OPTIONS = [
  { value: 'all', label: 'הכול' },
  { value: 'child', label: 'ילדים' },
  { value: 'caregiver', label: 'הורים מלווים' },
] as const satisfies readonly { value: ParticipantRoleFilter; label: string }[];

const STATUS_TONES: Record<ParticipantStatus, BadgeTone> = {
  registered: 'neutral',
  active: 'navy',
  completed: 'teal',
  withdrawn: 'red',
};

/** ערך שאינו קיים או שלא תועד: מוצג כקו מפריד, עם תיאור לקוראי מסך. */
function Missing({ label }: { label: string }) {
  return (
    <span className="text-slate-500" aria-label={label}>
      {MISSING_VALUE}
    </span>
  );
}

const HEADER_CELL = 'px-3 py-2.5 text-start font-semibold whitespace-nowrap';
const BODY_CELL = 'px-3 py-2 whitespace-nowrap';

function ParticipantsContent({ dataset }: { dataset: StudyDataset }) {
  const [roleFilter, setRoleFilter] = useState<ParticipantRoleFilter>('all');
  const rows = useMemo(() => buildParticipantRows(dataset), [dataset]);
  const visibleRows = useMemo(() => filterParticipantRows(rows, roleFilter), [rows, roleFilter]);

  const childCount = rows.filter((row) => row.role === 'child').length;

  return (
    <>
      {dataset.origin === 'synthetic' ? <SyntheticDataNotice /> : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          label="סינון לפי תפקיד"
          options={ROLE_FILTER_OPTIONS}
          value={roleFilter}
          onChange={setRoleFilter}
        />
        <p className="text-sm text-slate-600" aria-live="polite">
          מוצגות {formatNumber(visibleRows.length)} מתוך {formatNumber(rows.length)} רשומות ·{' '}
          {formatNumber(childCount)} ילדים רשומים
        </p>
      </div>

      <div
        role="region"
        aria-label="טבלת הנבדקים"
        tabIndex={0}
        className="overflow-x-auto rounded-lg border border-line bg-white"
      >
        <table className="w-full min-w-[56rem] border-collapse text-sm">
          <thead className="border-b border-line-strong bg-navy-50 text-navy-900">
            <tr>
              <th scope="col" className={HEADER_CELL}>
                מזהה פנימי
              </th>
              <th scope="col" className={HEADER_CELL}>
                קוד נבדק
              </th>
              <th scope="col" className={HEADER_CELL}>
                תפקיד
              </th>
              <th scope="col" className={HEADER_CELL}>
                משפחה
              </th>
              <th scope="col" className={HEADER_CELL}>
                מין
              </th>
              <th scope="col" className={HEADER_CELL}>
                גיל במפגש האחרון (חודשים)
              </th>
              <th scope="col" className={HEADER_CELL}>
                סטטוס
              </th>
              <th scope="col" className={HEADER_CELL}>
                תאריך רישום
              </th>
              <th scope="col" className={HEADER_CELL}>
                מפגשים שהושלמו
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {visibleRows.map((row) => (
              <tr key={row.id} className="hover:bg-slate-50">
                <th scope="row" className={`${BODY_CELL} text-start font-medium text-navy-900`}>
                  <LtrText>{row.id}</LtrText>
                </th>
                <td className={`${BODY_CELL} font-medium text-navy-900`}>
                  {row.code === null ? <Missing label="לא רלוונטי" /> : <LtrText>{row.code}</LtrText>}
                </td>
                <td className={BODY_CELL}>{PARTICIPANT_ROLE_LABELS[row.role]}</td>
                <td className={`${BODY_CELL} text-slate-700`}>
                  {row.familyId === null ? (
                    <Missing label="לא הוגדר מזהה משפחה" />
                  ) : (
                    <LtrText>{row.familyId}</LtrText>
                  )}
                </td>
                <td className={BODY_CELL}>
                  {row.sex === null ? <Missing label="לא רלוונטי" /> : SEX_LABELS[row.sex]}
                </td>
                <td className={`${BODY_CELL} tabular-nums`}>
                  {row.latestAgeMonths === null ? (
                    <Missing label={row.role === 'child' ? 'לא תועד' : 'לא רלוונטי'} />
                  ) : (
                    <LtrText>{formatAgeMonths(row.latestAgeMonths)}</LtrText>
                  )}
                </td>
                <td className={BODY_CELL}>
                  <Badge tone={STATUS_TONES[row.status]}>
                    {PARTICIPANT_STATUS_LABELS[row.status]}
                  </Badge>
                </td>
                <td className={BODY_CELL}>
                  <LtrText>{formatDate(row.registeredOn)}</LtrText>
                </td>
                <td className={`${BODY_CELL} tabular-nums`}>
                  {formatNumber(row.completedSessions)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function ParticipantsPage() {
  return (
    <div className="space-y-5 md:space-y-6">
      <PageIntro>
        רשימת הילדים הרשומים במחקר וההורים המלווים אותם. הילדים הם נבדקי המחקר ומזוהים באמצעות קוד
        נבדק בלבד, ללא פרטים מזהים. הוספה ועריכה של נבדקים ייכללו בשלב הפיתוח הבא.
      </PageIntro>
      <DataStatusGate emptyLead="רשימת הנבדקים תוצג כאן לאחר טעינת נתונים.">
        {(dataset) => <ParticipantsContent dataset={dataset} />}
      </DataStatusGate>
    </div>
  );
}
