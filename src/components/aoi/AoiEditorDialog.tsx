import { useCallback, useState } from 'react';
import { useReportUnsaved } from '../../hooks/useReportUnsaved';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { useCapabilities } from '../../hooks/useWorkspace';
import type { AoiSet, ReferenceImage, StudyDataset } from '../../models';
import type { AoiDraftGeometry } from '../../services/aoiEditor';
import { findApprovedAoiSet, findOpenAoiSet, listAoiSets } from '../../services/aoiSets';
import { formatNumber } from '../../utils/format';
import { EmptyState } from '../ui/EmptyState';
import { Modal } from '../ui/Modal';
import { AoiWorkspace } from './AoiWorkspace';

interface AoiEditorDialogProps {
  dataset: StudyDataset;
  image: ReferenceImage;
  /** תיאור התמונה, למשל "כפולה 3, גרסת תמונה 1". */
  imageLabel: string;
  editionArchived: boolean;
  onClose: () => void;
}

type View =
  | { kind: 'set'; id: string; notice?: string }
  | { kind: 'new'; basedOnId: string | null; geometry: AoiDraftGeometry | null; key: number };

/** ההודעה אחרי שמירה של גרסה חדשה (העורך עובר אז לגרסה השמורה). */
const SAVED_NOTICE = 'הגרסה נשמרה כטיוטה.';

function initialView(sets: readonly AoiSet[], open: AoiSet | null, approved: AoiSet | null): View | null {
  const preferred = open ?? approved ?? [...sets].sort((a, b) => b.versionNumber - a.versionNumber)[0];
  return preferred ? { kind: 'set', id: preferred.id } : null;
}

/**
 * עורך אזורי העניין של גרסת תמונה אחת, בחלון מלא. מציג את הגרסה הפתוחה (או המאושרת,
 * או האחרונה), מאפשר לעבור בין גרסאות ולפתוח גרסה חדשה, ומזהיר לפני ויתור על שינויים
 * שלא נשמרו.
 */
export function AoiEditorDialog({ dataset, image, imageLabel, editionArchived, onClose }: AoiEditorDialogProps) {
  const { canEdit } = useCapabilities();
  const sets = listAoiSets(dataset, image.id);
  const [view, setView] = useState<View | null>(() =>
    initialView(sets, findOpenAoiSet(dataset, image.id), findApprovedAoiSet(dataset, image.id)),
  );
  const [dirty, setDirty] = useState(false);
  const guard = useUnsavedGuard(dirty);
  useReportUnsaved(dirty);
  const reportDirty = useCallback((next: boolean) => {
    setDirty(next);
  }, []);

  const shown = view?.kind === 'set' ? sets.find((set) => set.id === view.id) ?? null : null;
  const basedOn = view?.kind === 'new' && view.basedOnId !== null ? sets.find((set) => set.id === view.basedOnId) ?? null : null;
  const startNew = (from: AoiSet | null, geometry?: AoiDraftGeometry) => {
    guard.guard(() => {
      setDirty(false);
      setView({ kind: 'new', basedOnId: from?.id ?? null, geometry: geometry ?? null, key: Date.now() });
    });
  };

  const description = `${formatNumber(image.widthPx)} × ${formatNumber(image.heightPx)} פיקסלים · גיבוב התמונה ${image.sha256.slice(0, 12)}…`;

  let body;
  if (view === null || (view.kind === 'set' && shown === null)) {
    body = canEdit && !editionArchived ? (
      <AoiWorkspace
        key="new-empty"
        dataset={dataset}
        image={image}
        imageLabel={imageLabel}
        set={null}
        basedOn={null}
        editionArchived={editionArchived}
        onSaved={(id) => {
          setDirty(false);
          setView({ kind: 'set', id, notice: SAVED_NOTICE });
        }}
        onDirtyChange={reportDirty}
        onOpenVersion={(id) => {
          guard.guard(() => {
            setView({ kind: 'set', id });
          });
        }}
        onStartNew={startNew}
      />
    ) : (
      <EmptyState title="לתמונה זו אין עדיין הגדרות AOI" description="הגדרות יתווספו על ידי חוקרי המחקר." />
    );
  } else {
    body = (
      <AoiWorkspace
        key={view.kind === 'set' ? view.id : `new-${String(view.key)}`}
        dataset={dataset}
        image={image}
        imageLabel={imageLabel}
        set={shown}
        basedOn={basedOn}
        {...(view.kind === 'new' && view.geometry !== null ? { initialGeometry: view.geometry } : {})}
        {...(view.kind === 'set' && view.notice !== undefined ? { initialNotice: view.notice } : {})}
        editionArchived={editionArchived}
        onSaved={(id) => {
          setDirty(false);
          setView({ kind: 'set', id, notice: SAVED_NOTICE });
        }}
        onDirtyChange={reportDirty}
        onOpenVersion={(id) => {
          guard.guard(() => {
            setDirty(false);
            setView({ kind: 'set', id });
          });
        }}
        onStartNew={startNew}
      />
    );
  }

  return (
    <Modal
      variant="full"
      title={`אזורי עניין (AOI) – ${imageLabel}`}
      description={description}
      onClose={() => {
        guard.guard(onClose);
      }}
    >
      {body}
      {guard.dialog}
    </Modal>
  );
}
