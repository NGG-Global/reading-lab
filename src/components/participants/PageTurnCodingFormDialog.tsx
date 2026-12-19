import { useCallback, useState } from 'react';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import type { ExperimentalCondition, PageTurnCoding, StudyDataset } from '../../models';
import { PageTurnObservationForm } from '../h3/PageTurnObservationForm';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

interface PageTurnCodingFormDialogProps {
  dataset: StudyDataset;
  /** תנאי הכתב המומצא של המפגש. */
  condition: ExperimentalCondition;
  /** `null` – תצפית חדשה. אחרת – תיקון של תצפית של החוקר/ת המחובר/ת. */
  coding: PageTurnCoding | null;
  onClose: () => void;
}

/**
 * רישום או תיקון של תצפית הדפדוף הראשון מכרטיס הנבדק, בלי נגן: הזמן מוזן ידנית. הצפייה
 * בווידאו וקליטת הזמן מהנגן נעשות בתור הסיווג בעמוד ההקלטות.
 */
export function PageTurnCodingFormDialog({
  dataset,
  condition,
  coding,
  onClose,
}: PageTurnCodingFormDialogProps) {
  const [isDirty, setIsDirty] = useState(false);
  const { guard, dialog } = useUnsavedGuard(isDirty);
  const handleDirtyChange = useCallback((dirty: boolean) => {
    setIsDirty(dirty);
  }, []);
  const close = () => {
    guard(onClose);
  };

  return (
    <Modal
      title={coding ? 'תיקון תצפית דפדוף' : 'רישום תצפית דפדוף'}
      description="הפעולה הראשונה עם הספר בכתב המומצא, כפי שנראתה בקטע. הצפייה בווידאו וקליטת הזמן מהנגן זמינות בתור הסיווג בעמוד ההקלטות."
      onClose={close}
    >
      <PageTurnObservationForm
        dataset={dataset}
        condition={condition}
        fixedRecording={null}
        coding={coding}
        onDirtyChange={handleDirtyChange}
        onSaved={onClose}
        extraActions={<Button onClick={close}>ביטול</Button>}
      />
      {dialog}
    </Modal>
  );
}
