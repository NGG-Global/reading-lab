import { Lock } from 'lucide-react';
import { useCallback, useState } from 'react';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { useCanEdit } from '../../hooks/useWorkspace';
import type { StudyDataset } from '../../models';
import type { ParticipantTableRow } from '../../services/participantTable';
import { RESEARCH_STATUS_LABELS } from '../../utils/labels';
import { LtrText } from '../ui/LtrText';
import { Modal } from '../ui/Modal';
import { getTabId, getTabPanelId, Tabs } from '../ui/Tabs';
import { GeneralDetailsTab } from './GeneralDetailsTab';
import { PageTurnCodingTab } from './PageTurnCodingTab';
import { ProcessingTab } from './ProcessingTab';
import { QuestionnaireTab } from './QuestionnaireTab';
import { RecordingsTab } from './RecordingsTab';
import { SessionTab } from './SessionTab';

const TABS = [
  { id: 'general', label: 'פרטים כלליים' },
  { id: 'session', label: 'מהלך הניסוי' },
  { id: 'recordings', label: 'הקלטות' },
  { id: 'questionnaire', label: 'שאלון CDI-III' },
  { id: 'processing', label: 'עיבוד נתונים' },
  { id: 'pageTurn', label: 'קידוד דפדוף' },
] as const;

type TabId = (typeof TABS)[number]['id'];

const TAB_ID_PREFIX = 'participant-detail';

interface ParticipantDetailPanelProps {
  dataset: StudyDataset;
  row: ParticipantTableRow;
  /** המפגש שהוצג בשורת הטבלה בעת הפתיחה. */
  initialSessionId: string | null;
  researcherIds: readonly string[];
  onClose: () => void;
}

/**
 * סביבת העבודה של נבדק/ת: חלונית רחבה עם שש לשוניות. הנבדק/ת שנבחר/ה נשמר/ת
 * במצב הרכיב בלבד ואינו/ה מופיע/ה בכתובת העמוד.
 */
export function ParticipantDetailPanel({
  dataset,
  row,
  initialSessionId,
  researcherIds,
  onClose,
}: ParticipantDetailPanelProps) {
  const [activeTab, setActiveTab] = useState<TabId>('general');
  const [selectedSessionId, setSelectedSessionId] = useState(initialSessionId);
  const [isCreatingSession, setIsCreatingSession] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const { guard, dialog } = useUnsavedGuard(isDirty);

  // המפגש שנבחר עשוי להיעלם לאחר ביטול שינוי; במקרה כזה מוצג המפגש הרלוונטי.
  const view =
    row.sessions.find((candidate) => candidate.session.id === selectedSessionId) ??
    row.sessions.find((candidate) => candidate.session.id === row.relevantSessionId) ??
    null;

  const handleDirtyChange = useCallback((dirty: boolean) => {
    setIsDirty(dirty);
  }, []);

  const selectSession = (sessionId: string) => {
    guard(() => {
      setIsCreatingSession(false);
      setSelectedSessionId(sessionId);
    });
  };

  const { child } = row;
  const canEdit = useCanEdit();

  return (
    <Modal
      variant="panel"
      title={`נבדק ${child.code}`}
      description={
        <>
          מזהה פנימי <LtrText>{child.id}</LtrText> · {RESEARCH_STATUS_LABELS[row.researchStatus]}
        </>
      }
      closeLabel="סגירת פרטי הנבדק"
      onClose={() => {
        guard(onClose);
      }}
    >
      {canEdit ? null : (
        <p className="mb-4 flex items-start gap-2 rounded-md border border-line bg-surface-sunken px-3 py-2 text-sm text-ink-2">
          <Lock size={16} className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true" />
          לקריאה בלבד: התפקיד שלך במחקר, או מצב המחקר, אינו מתיר עריכה.
        </p>
      )}
      <Tabs
        label="פרטי הנבדק"
        idPrefix={TAB_ID_PREFIX}
        tabs={TABS}
        activeId={activeTab}
        onChange={(tab) => {
          guard(() => {
            setIsCreatingSession(false);
            setActiveTab(tab);
          });
        }}
      />
      <div
        role="tabpanel"
        id={getTabPanelId(TAB_ID_PREFIX, activeTab)}
        aria-labelledby={getTabId(TAB_ID_PREFIX, activeTab)}
        tabIndex={0}
        className="pt-5 focus:outline-none"
      >
        {activeTab === 'general' ? (
          <GeneralDetailsTab dataset={dataset} row={row} onDirtyChange={handleDirtyChange} />
        ) : null}
        {activeTab === 'session' ? (
          <SessionTab
            dataset={dataset}
            row={row}
            sessionId={view?.session.id ?? null}
            isCreating={isCreatingSession}
            researcherIds={researcherIds}
            onSelectSession={selectSession}
            onStartCreating={() => {
              guard(() => {
                setIsCreatingSession(true);
              });
            }}
            onStopCreating={() => {
              setIsCreatingSession(false);
            }}
            onSaved={(sessionId) => {
              setIsCreatingSession(false);
              setSelectedSessionId(sessionId);
            }}
            onDirtyChange={handleDirtyChange}
          />
        ) : null}
        {activeTab === 'recordings' ? (
          <RecordingsTab dataset={dataset} row={row} view={view} onSelectSession={selectSession} />
        ) : null}
        {activeTab === 'questionnaire' ? (
          <QuestionnaireTab dataset={dataset} row={row} onDirtyChange={handleDirtyChange} />
        ) : null}
        {activeTab === 'processing' ? (
          <ProcessingTab row={row} view={view} onSelectSession={selectSession} />
        ) : null}
        {activeTab === 'pageTurn' ? (
          <PageTurnCodingTab
            dataset={dataset}
            row={row}
            view={view}
            researcherIds={researcherIds}
            onSelectSession={selectSession}
          />
        ) : null}
      </div>
      {dialog}
    </Modal>
  );
}
