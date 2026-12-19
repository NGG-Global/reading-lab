import { useCallback, useMemo, useState } from 'react';
import { DataOriginNotice } from '../components/DataOriginNotice';
import { DataStatusGate } from '../components/DataStatusGate';
import { PageIntro } from '../components/PageIntro';
import { H3AdjudicationWorkspace } from '../components/h3/H3AdjudicationWorkspace';
import { ClassificationQueue } from '../components/recordings/ClassificationQueue';
import { RecordingsWorkspace } from '../components/recordings/RecordingsWorkspace';
import { getTabId, getTabPanelId, Tabs } from '../components/ui/Tabs';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import type { StudyDataset } from '../models';
import { assessH3, countH3StatusGroups } from '../services/h3Assessment';
import { buildClassificationQueue } from '../services/recordingClassification';
import { formatNumber } from '../utils/format';

type RecordingsTab = 'table' | 'queue' | 'h3';
const TAB_PREFIX = 'recordings-view';

function RecordingsTabs({ dataset }: { dataset: StudyDataset }) {
  // הלשונית הפעילה נשמרת במצב הרכיב בלבד – לא בכתובת העמוד.
  const [tab, setTab] = useState<RecordingsTab>('table');
  const [isQueueDirty, setIsQueueDirty] = useState(false);
  const { guard, dialog } = useUnsavedGuard(isQueueDirty);
  const pending = useMemo(() => buildClassificationQueue(dataset).counts.pending, [dataset]);
  const toAdjudicate = useMemo(
    () => countH3StatusGroups(assessH3(dataset)).needs_adjudication,
    [dataset],
  );
  const onQueueDirtyChange = useCallback((dirty: boolean) => {
    setIsQueueDirty(dirty);
  }, []);

  return (
    <>
      <Tabs
        label="תצוגות ההקלטות"
        idPrefix={TAB_PREFIX}
        tabs={[
          { id: 'table', label: 'כל ההקלטות' },
          { id: 'queue', label: `ממתינות לסיווג (${formatNumber(pending)})` },
          { id: 'h3', label: `הכרעת H3 (${formatNumber(toAdjudicate)})` },
        ]}
        activeId={tab}
        onChange={(next) => {
          if (next === tab) return;
          guard(() => {
            setIsQueueDirty(false);
            setTab(next);
          });
        }}
      />
      <div
        role="tabpanel"
        id={getTabPanelId(TAB_PREFIX, tab)}
        aria-labelledby={getTabId(TAB_PREFIX, tab)}
        className="space-y-5 md:space-y-6"
      >
        {tab === 'table' ? <RecordingsWorkspace dataset={dataset} /> : null}
        {tab === 'queue' ? (
          <ClassificationQueue dataset={dataset} onDirtyChange={onQueueDirtyChange} />
        ) : null}
        {tab === 'h3' ? <H3AdjudicationWorkspace dataset={dataset} /> : null}
      </div>
      {dialog}
    </>
  );
}

export function RecordingsPage() {
  return (
    <div className="space-y-5 md:space-y-6">
      <PageIntro>
        ניהול הקלטות מעקב העיניים: סיווג הקטעים לספר ולשפה, זמינות הקבצים, בקרת איכות, מיפוי
        וסימון אזורי עניין. מוצגים הפניות ומטא־נתונים בלבד, ללא מדדי מבט. בלשונית "ממתינות
        לסיווג" אפשר לצפות בקובץ וידאו מהמכשיר ולרשום את תצפית הדפדוף בספר הכתב המומצא; הקובץ
        אינו מועלה ואינו נשמר. בלשונית "הכרעת H3" נבחרת התצפית שנכנסת לניתוח.
      </PageIntro>
      <DataStatusGate emptyLead="רשימת ההקלטות תוצג כאן לאחר טעינת נתונים.">
        {(dataset) => (
          <>
            <DataOriginNotice origin={dataset.origin} />
            <RecordingsTabs dataset={dataset} />
          </>
        )}
      </DataStatusGate>
    </div>
  );
}
