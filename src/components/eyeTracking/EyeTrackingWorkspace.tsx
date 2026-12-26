import { useDeferredValue } from 'react';
import { useEyeTracking } from '../../hooks/useEyeTracking';
import type { StudyDataset } from '../../models';
import { Tabs, getTabId, getTabPanelId } from '../ui/Tabs';
import { EyeTrackingSourcesCard } from './EyeTrackingSourcesCard';
import { ObservationTabs } from './ObservationTabs';
import { RawDataTab } from './RawDataTab';
import { EXPLORER_TABS } from './explorerTabs';

const PREFIX = 'eye-tracking';

/**
 * עמוד נתוני המבט: בחירת הנתונים, ומתחתיה הלשוניות. חישוב התצפיות נמשך כמה שניות במאות
 * אלפי קיבועים, ולכן הוא נדחה עד שהעמוד כבר מוצג.
 */
export function EyeTrackingWorkspace({ dataset }: { dataset: StudyDataset }) {
  const { tab, setTab } = useEyeTracking();
  const ready = useDeferredValue<StudyDataset | null>(dataset, null);
  return (
    <div className="space-y-5 md:space-y-6">
      <EyeTrackingSourcesCard dataset={dataset} />
      <div>
        <Tabs label="תצוגות של נתוני המבט" idPrefix={PREFIX} tabs={EXPLORER_TABS} activeId={tab} onChange={setTab} />
        <div role="tabpanel" id={getTabPanelId(PREFIX, tab)} aria-labelledby={getTabId(PREFIX, tab)} className="pt-5">
          {tab === 'raw' ? (
            <RawDataTab dataset={dataset} />
          ) : ready === null ? (
            <p role="status" className="text-sm text-ink-2">
              מחשב את התצפיות…
            </p>
          ) : (
            <ObservationTabs dataset={ready} tab={tab} onTabChange={setTab} />
          )}
        </div>
      </div>
    </div>
  );
}
