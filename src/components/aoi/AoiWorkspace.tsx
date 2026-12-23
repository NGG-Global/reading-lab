import { CircleCheck, GitBranch, Info, ShieldCheck, TriangleAlert, Undo2 } from 'lucide-react';
import { useEffect, useMemo, useReducer, useState, type ReactNode } from 'react';
import { useReferenceImageStore, useStoredReferenceImages } from '../../hooks/useReferenceImageStore';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import { useCapabilities, useReviewerCode } from '../../hooks/useWorkspace';
import type { AoiCategory, AoiSet, ReferenceImage, StudyDataset } from '../../models';
import {
  createEditorState,
  geometryChanged,
  reduceAoiEditor,
  type AoiDraftGeometry,
  type AoiEditorAction,
  type AoiEditorState,
} from '../../services/aoiEditor';
import { validateAoiGeometry } from '../../services/aoiGeometry';
import {
  aoiSetIntegrity,
  buildAoiApprovalChanges,
  buildAoiArchiveChanges,
  buildAoiDraftSaveChanges,
  buildAoiReturnToDraftChanges,
  buildAoiReviewChanges,
  buildNewAoiSetChanges,
  findApprovedAoiSet,
  findOpenAoiSet,
  geometryForImage,
  listAoiSets,
} from '../../services/aoiSets';
import { pickVersions, withExpectedVersions } from '../../services/writePlan';
import { toIsoDate } from '../../utils/dates';
import { formatNumber } from '../../utils/format';
import { AOI_CATEGORY_LABELS, AOI_INTEGRITY_LABELS, AOI_SET_STATUS_LABELS } from '../../utils/labels';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { LtrText } from '../ui/LtrText';
import { AoiCanvas, type AoiPointerInfo, type AoiTool } from './AoiCanvas';
import { AoiDisplayPanel } from './AoiDisplayPanel';
import { AoiGeometryTransfer } from './AoiGeometryTransfer';
import { AoiOverlapPanel } from './AoiOverlapPanel';
import { AoiPointProbe } from './AoiPointProbe';
import { AoiRegionPanel } from './AoiRegionPanel';
import { AoiToolbar } from './AoiToolbar';
import { AoiVersionPanel } from './AoiVersionPanel';

interface AoiWorkspaceProps {
  dataset: StudyDataset;
  image: ReferenceImage;
  /** תיאור התמונה, למשל "כפולה 3, גרסת תמונה 1". */
  imageLabel: string;
  /** הגרסה המוצגת. `null` – גרסה חדשה שטרם נשמרה. */
  set: AoiSet | null;
  /** לגרסה חדשה: הגרסה שממנה הועתקה הגיאומטריה. */
  basedOn: AoiSet | null;
  /** גיאומטריה התחלתית לגרסה חדשה (למשל מקובץ JSON שיובא). */
  initialGeometry?: AoiDraftGeometry;
  /** הודעה שמוצגת עם פתיחת הגרסה (למשל אחרי שמירה של גרסה חדשה). */
  initialNotice?: string;
  editionArchived: boolean;
  onSaved: (setId: string) => void;
  onDirtyChange: (dirty: boolean) => void;
  onOpenVersion: (setId: string) => void;
  onStartNew: (basedOn: AoiSet | null, geometry?: AoiDraftGeometry) => void;
}

type WorkspaceAction = AoiEditorAction | { type: 'reset'; geometry: AoiDraftGeometry };

const EMPTY_GEOMETRY: AoiDraftGeometry = { regions: [], resolutions: [] };

function geometryOf(set: Pick<AoiSet, 'regions' | 'resolutions'>): AoiDraftGeometry {
  return { regions: set.regions, resolutions: set.resolutions };
}

function Section({ title, children, open = true }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details open={open} className="group rounded-lg border border-line bg-surface">
      <summary className="flex min-h-11 cursor-pointer items-center px-3">
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
      </summary>
      <div className="border-t border-line p-3">{children}</div>
    </details>
  );
}

/**
 * משטח העבודה של גרסה אחת: העורך, הבדיקות, ומעברי המצב (טיוטה, נבדקה, מאושרת). כל
 * שמירה היא פעולה מפורשת עם הגרסה שממנה העריכה התחילה; שינוי של מישהו אחר אינו נדרס.
 * גרסה מאושרת או מוחלפת מוצגת לקריאה בלבד ואינה משתנה לעולם.
 */
export function AoiWorkspace({
  dataset,
  image,
  imageLabel,
  set,
  basedOn,
  initialGeometry,
  initialNotice,
  editionArchived,
  onSaved,
  onDirtyChange,
  onOpenVersion,
  onStartNew,
}: AoiWorkspaceProps) {
  const store = useReferenceImageStore();
  const stored = store.get(image.sha256);
  const wantedImages = useMemo(() => [image], [image]);
  useStoredReferenceImages(wantedImages);
  const { canEdit, canArchive } = useCapabilities();
  const actor = useReviewerCode();
  const { versions } = useStudyData();
  const saveAction = useSaveAction();
  const size = { widthPx: image.widthPx, heightPx: image.heightPx };

  const startGeometry = set ? geometryOf(set) : (initialGeometry ?? (basedOn ? geometryOf(basedOn) : EMPTY_GEOMETRY));
  const [state, dispatch] = useReducer(
    (current: AoiEditorState, action: WorkspaceAction) =>
      action.type === 'reset' ? createEditorState(action.geometry) : reduceAoiEditor(current, action, size),
    startGeometry,
    createEditorState,
  );
  const currentVersion = set === null ? null : (versions[set.id] ?? null);
  const [base, setBase] = useState<{ version: number | null; geometry: AoiDraftGeometry }>(() => ({
    version: currentVersion,
    geometry: startGeometry,
  }));

  // הגרסה השמורה השתנתה (שמירה שלנו, מעבר מצב, או חוקר/ת אחר/ת). גיאומטריה זהה – אימוץ
  // הגרסה; עריכה נקייה – טעינת הגרסה העדכנית; עריכה עם שינויים – הודעה, ושום דבר לא נדרס.
  if (set !== null && currentVersion !== base.version) {
    const storedGeometry = geometryOf(set);
    if (!geometryChanged(storedGeometry, state.present)) {
      setBase({ version: currentVersion, geometry: storedGeometry });
    } else if (!geometryChanged(base.geometry, state.present)) {
      setBase({ version: currentVersion, geometry: storedGeometry });
      dispatch({ type: 'reset', geometry: storedGeometry });
    }
  }
  const outdated = set !== null && currentVersion !== base.version;
  const dirty = geometryChanged(base.geometry, state.present);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tool, setTool] = useState<AoiTool>('select');
  const [drawCategory, setDrawCategory] = useState<AoiCategory>('print');
  const [opacity, setOpacity] = useState(0.35);
  const [hidden, setHidden] = useState<ReadonlySet<AoiCategory>>(() => new Set());
  const [showLabels, setShowLabels] = useState(true);
  const [pointer, setPointer] = useState<AoiPointerInfo | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'approve' | 'archive' | null>(null);
  const [notice, setNotice] = useState<string | null>(initialNotice ?? null);

  const geometryInput = useMemo(() => geometryForImage(image, state.present), [image, state.present]);
  const report = useMemo(() => validateAoiGeometry(geometryInput), [geometryInput]);
  const flaggedIds = useMemo(
    () =>
      new Set(
        report.issues
          .filter((issue) => issue.code === 'overlap_unresolved' || issue.code === 'resolution_cycle')
          .flatMap((issue) => issue.regionIds),
      ),
    [report],
  );
  const integrity = set ? aoiSetIntegrity(set, image) : basedOn ? aoiSetIntegrity(basedOn, image) : [];
  const allSets = listAoiSets(dataset, image.id);
  const openSet = findOpenAoiSet(dataset, image.id);
  const approvedSet = findApprovedAoiSet(dataset, image.id);

  const isOpenStatus = set === null || ((set.status === 'draft' || set.status === 'reviewed') && set.archivedOn === null);
  const canWrite = canEdit && actor !== null && !editionArchived && integrity.length === 0;
  const editable = canWrite && isOpenStatus && stored !== null;
  const readOnly = !editable;

  const reasons: string[] = [];
  if (!canEdit) reasons.push('צפייה בלבד: עריכה זמינה לחוקרים במחקר פעיל.');
  else if (actor === null) reasons.push('לחברות שלך במחקר אין קוד חוקר/ת, ולכן אי אפשר לשמור.');
  if (editionArchived) reasons.push('המהדורה בארכיון: ההגדרות מוצגות לקריאה בלבד.');
  if (set?.status === 'approved') reasons.push('גרסה מאושרת אינה משתנה. שינוי נעשה בגרסה חדשה על בסיסה.');
  if (set?.status === 'superseded') reasons.push('גרסה שהוחלפה נשמרת כפי שהייתה ואינה משתנה.');
  if (set !== null && set.archivedOn !== null) reasons.push('גרסה בארכיון אינה משתנה.');
  if (stored === null && canEdit && isOpenStatus) {
    const state = store.stateOf(image.sha256);
    reasons.push(
      state === 'loading' || state === 'stored' || state === 'unknown'
        ? 'התמונה נטענת מהמאגר. השרטוט יתאפשר כשהטעינה תסתיים.'
        : 'כדי לשרטט ולבדוק יש לבחור את תמונות המהדורה במכשיר (בכרטיס המהדורה), או לשמור אותן במאגר המחקר.',
    );
  }

  const context = () => (actor === null ? null : { actor, now: new Date() });
  const expected = (ids: string[]) => {
    const picked = pickVersions(versions, ids);
    return set !== null && base.version !== null ? { ...picked, [set.id]: base.version } : picked;
  };

  const handleAction = (action: AoiEditorAction) => {
    if (readOnly) return;
    setNotice(null);
    if (action.type === 'add') setSelectedId(`R${String(state.lastRegionNumber + 1)}`);
    if (action.type === 'delete' && action.regionId === selectedId) setSelectedId(null);
    dispatch(action);
  };

  const saveGeometry = () => {
    const ctx = context();
    if (ctx === null || !report.savable) return;
    if (set === null) {
      const { changes, setId } = buildNewAoiSetChanges(dataset, image, state.present, basedOn, ctx);
      void saveAction.save(changes, `נשמרה גרסת AOI חדשה: ${imageLabel}`).then((outcome) => {
        if (outcome.ok) onSaved(outcome.createdIds[setId] ?? setId);
      });
      return;
    }
    const changes = withExpectedVersions(buildAoiDraftSaveChanges(set, state.present, ctx), expected([]));
    void saveAction.save(changes, `נשמרה טיוטת AOI: ${imageLabel}`).then((outcome) => {
      if (outcome.ok) setNotice(set.status === 'reviewed' ? 'הטיוטה נשמרה והגרסה חזרה למצב טיוטה.' : 'הטיוטה נשמרה.');
    });
  };

  const markReviewed = () => {
    const ctx = context();
    if (ctx === null || set === null) return;
    void saveAction
      .save(withExpectedVersions(buildAoiReviewChanges(set, ctx), expected([])), `גרסת AOI סומנה כנבדקת: ${imageLabel}`)
      .then((outcome) => {
        if (outcome.ok) setNotice('הגרסה סומנה כנבדקת וממתינה לאישור.');
      });
  };

  const returnToDraft = () => {
    if (set === null) return;
    void saveAction
      .save(withExpectedVersions(buildAoiReturnToDraftChanges(set), expected([])), `גרסת AOI הוחזרה לטיוטה: ${imageLabel}`)
      .then((outcome) => {
        if (outcome.ok) setNotice('הגרסה הוחזרה לטיוטה.');
      });
  };

  const approve = () => {
    setConfirm(null);
    const ctx = context();
    if (ctx === null || set === null) return;
    const changes = buildAoiApprovalChanges(dataset, set, image, ctx);
    const ids = (changes.aoiSets ?? []).map((entry) => entry.id);
    void saveAction
      .save(withExpectedVersions(changes, expected(ids)), `גרסת AOI אושרה: ${imageLabel}`)
      .then((outcome) => {
        if (outcome.ok) setNotice('הגרסה אושרה. היא אינה משתנה עוד.');
      });
  };

  const archive = () => {
    setConfirm(null);
    if (set === null) return;
    void saveAction
      .save(
        withExpectedVersions(buildAoiArchiveChanges(set, toIsoDate(new Date())), expected([])),
        `גרסת AOI הועברה לארכיון: ${imageLabel}`,
      )
      .then((outcome) => {
        if (outcome.ok) setNotice('הגרסה הועברה לארכיון. היא אינה נמחקת.');
      });
  };

  const reloadLatest = () => {
    saveAction.reloadLatest(() => {
      if (set === null) return;
      const storedGeometry = geometryOf(set);
      setBase({ version: currentVersion, geometry: storedGeometry });
      dispatch({ type: 'reset', geometry: storedGeometry });
    });
  };

  const busy = saveAction.isBusy;
  const hasRegions = state.present.regions.length > 0;
  const canSave = editable && !outdated && report.savable && (set === null ? hasRegions : dirty);
  const reviewReady = !dirty && !outdated && report.approvable && stored !== null && canWrite;
  const newVersionBlockedBy = openSet !== null && openSet.id !== set?.id ? openSet : null;
  const unresolved = report.issues.filter((issue) => issue.code === 'overlap_unresolved').length;

  const statusLine =
    set === null ? (
      <Badge tone="info" dot>
        {basedOn ? `גרסה חדשה על בסיס גרסה ${formatNumber(basedOn.versionNumber)} – טרם נשמרה` : 'גרסה חדשה – טרם נשמרה'}
      </Badge>
    ) : (
      <Badge tone={set.status === 'approved' ? 'success' : set.status === 'reviewed' ? 'info' : 'neutral'} dot>
        {AOI_SET_STATUS_LABELS[set.status]}
      </Badge>
    );

  const pointerText = pointer
    ? `x ${pointer.image.x.toFixed(2)}, y ${pointer.image.y.toFixed(2)} · ${(pointer.image.x / image.widthPx).toFixed(4)}, ${(pointer.image.y / image.heightPx).toFixed(4)} · ${String(pointer.snapped.x)}, ${String(pointer.snapped.y)}`
    : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-line bg-surface px-3 py-2">
        <p className="text-sm font-semibold text-ink">
          {set === null ? 'גרסה חדשה' : `גרסה ${formatNumber(set.versionNumber)}`}
        </p>
        {statusLine}
        <span className="text-xs text-ink-2">
          {`${formatNumber(state.present.regions.length)} אזורים`}
          {dirty ? ' · יש שינויים שלא נשמרו' : ''}
        </span>
        <div className="ms-auto flex flex-wrap items-center gap-2">
          {editable ? (
            <Button variant="primary" disabled={!canSave || busy} onClick={saveGeometry}>
              {set === null ? 'שמירת הגרסה כטיוטה' : 'שמירת הטיוטה'}
            </Button>
          ) : null}
          {set?.status === 'draft' && set.archivedOn === null && canWrite ? (
            <Button
              icon={<CircleCheck size={16} aria-hidden="true" />}
              disabled={!reviewReady || busy}
              onClick={markReviewed}
            >
              סימון כנבדקת
            </Button>
          ) : null}
          {set?.status === 'reviewed' && set.archivedOn === null && canWrite ? (
            <>
              <Button icon={<Undo2 size={16} aria-hidden="true" />} disabled={busy || dirty} onClick={returnToDraft}>
                החזרה לטיוטה
              </Button>
              <Button
                variant="primary"
                icon={<ShieldCheck size={16} aria-hidden="true" />}
                disabled={!reviewReady || busy}
                onClick={() => {
                  setConfirm('approve');
                }}
              >
                אישור הגרסה
              </Button>
            </>
          ) : null}
          {set !== null && (set.status === 'approved' || set.status === 'superseded') && canWrite ? (
            newVersionBlockedBy ? (
              <Button
                onClick={() => {
                  onOpenVersion(newVersionBlockedBy.id);
                }}
              >
                {`לטיוטה הפתוחה (גרסה ${formatNumber(newVersionBlockedBy.versionNumber)})`}
              </Button>
            ) : (
              <Button
                icon={<GitBranch size={16} aria-hidden="true" />}
                disabled={busy}
                onClick={() => {
                  onStartNew(set);
                }}
              >
                גרסה חדשה על בסיס זו
              </Button>
            )
          ) : null}
          {set !== null && isOpenStatus && canArchive && canEdit ? (
            <Button
              variant="ghost"
              disabled={busy || dirty}
              onClick={() => {
                setConfirm('archive');
              }}
            >
              העברה לארכיון
            </Button>
          ) : null}
        </div>
      </div>

      {integrity.length > 0 ? (
        <div role="alert" className="rounded-md border border-danger-line bg-danger-soft px-3 py-2 text-sm text-danger-ink">
          <p className="flex items-center gap-2 font-medium">
            <TriangleAlert size={16} aria-hidden="true" />
            ההגדרות אינן תואמות את גרסת התמונה, ולכן אינן נערכות, אינן מאושרות ואינן משמשות לסיווג.
          </p>
          <ul className="mt-1 space-y-0.5">
            {integrity.map((issue) => (
              <li key={issue}>{AOI_INTEGRITY_LABELS[issue]}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {reasons.length > 0 ? (
        <ul className="space-y-1 rounded-md border border-line bg-surface-sunken px-3 py-2 text-sm text-ink-2">
          {reasons.map((reason) => (
            <li key={reason} className="flex items-start gap-2">
              <Info size={15} className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true" />
              {reason}
            </li>
          ))}
        </ul>
      ) : null}
      {set?.status === 'draft' && canWrite && !report.approvable && !dirty ? (
        <p className="text-sm text-ink-2">
          {unresolved > 0
            ? 'סימון כנבדקת אפשרי לאחר הכרעה בכל החפיפות בין קטגוריות שונות.'
            : 'סימון כנבדקת אפשרי לאחר תיקון הממצאים בגיאומטריה.'}
        </p>
      ) : null}
      {dirty && set !== null && set.status !== 'draft' && editable ? (
        <p className="text-sm text-ink-2">שמירת שינוי בגיאומטריה מחזירה את הגרסה למצב טיוטה, והבדיקה הקודמת מתבטלת.</p>
      ) : null}
      <SaveFeedback failure={saveAction.failure} isOutdated={outdated && dirty} onReloadLatest={reloadLatest} />
      {notice ? (
        <p role="status" className="text-sm text-success-ink">
          {notice}
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-2">
          <AoiToolbar
            tool={tool}
            onTool={setTool}
            drawCategory={drawCategory}
            onDrawCategory={setDrawCategory}
            readOnly={readOnly}
            canUndo={state.past.length > 0}
            canRedo={state.future.length > 0}
            onUndo={() => {
              handleAction({ type: 'undo' });
            }}
            onRedo={() => {
              handleAction({ type: 'redo' });
            }}
            onDelete={
              selectedId !== null && state.present.regions.some((region) => region.id === selectedId)
                ? () => {
                    setPendingDelete(selectedId);
                  }
                : null
            }
          />
          <div className="h-[55dvh] min-h-72 lg:h-[calc(100dvh-17rem)]">
            <AoiCanvas
              widthPx={image.widthPx}
              heightPx={image.heightPx}
              dataUrl={stored?.dataUrl ?? null}
              label={`תמונת הייחוס עם אזורי העניין: ${imageLabel}`}
              regions={state.present.regions}
              hiddenCategories={hidden}
              opacity={opacity}
              showLabels={showLabels}
              selectedId={selectedId}
              flaggedIds={flaggedIds}
              tool={tool}
              drawCategory={drawCategory}
              readOnly={readOnly}
              onSelect={setSelectedId}
              onAction={handleAction}
              onRequestDelete={setPendingDelete}
              onPointerInfo={setPointer}
            />
          </div>
          <p className="min-h-5 text-xs text-ink-2" aria-live="off">
            {pointerText === null ? (
              `התמונה: ${formatNumber(image.widthPx)} × ${formatNumber(image.heightPx)} פיקסלים. מיקום המצביע מוצג כאן בקואורדינטות התמונה המקורית.`
            ) : (
              <>
                {'מיקום (פיקסלים · מנורמל · קודקוד יוצמד ל-): '}
                <LtrText mono>{pointerText}</LtrText>
                {pointer?.inside === false ? ' · מחוץ לתמונה' : ''}
              </>
            )}
          </p>
        </div>

        <aside className="min-w-0 space-y-3" aria-label="פרטי הגדרות ה-AOI">
          <Section title={`האזורים (${formatNumber(state.present.regions.length)})`}>
            <AoiRegionPanel
              regions={state.present.regions}
              issues={report.issues}
              selectedId={selectedId}
              readOnly={readOnly}
              onSelect={setSelectedId}
              onSetCategory={(regionId, category) => {
                handleAction({ type: 'set_category', regionId, category });
              }}
              onRequestDelete={setPendingDelete}
            />
          </Section>
          <Section title="חפיפות והכרעות">
            <AoiOverlapPanel
              regions={state.present.regions}
              overlaps={report.overlaps}
              issues={report.issues}
              readOnly={readOnly}
              onResolve={(regionA, regionB, winner) => {
                handleAction({ type: 'resolve', regionA, regionB, winner });
              }}
              onSelect={setSelectedId}
            />
          </Section>
          <Section title="תצוגה">
            <AoiDisplayPanel
              regions={state.present.regions}
              opacity={opacity}
              onOpacity={setOpacity}
              hidden={hidden}
              onToggle={(category) => {
                setHidden((current) => {
                  const next = new Set(current);
                  if (next.has(category)) next.delete(category);
                  else next.add(category);
                  return next;
                });
              }}
              showLabels={showLabels}
              onShowLabels={setShowLabels}
            />
          </Section>
          <Section title="בדיקת נקודה" open={false}>
            <AoiPointProbe geometry={geometryInput} />
          </Section>
          <Section title={`גרסאות (${formatNumber(allSets.length)})`} open={false}>
            <AoiVersionPanel
              sets={allSets}
              image={image}
              currentId={set?.id ?? null}
              currentRecordVersion={currentVersion}
              onOpen={onOpenVersion}
            />
            {approvedSet === null ? (
              <p className="mt-2 text-xs text-ink-2">לתמונה זו אין עדיין גרסה מאושרת: הסיווג המקומי אינו זמין עבורה.</p>
            ) : null}
          </Section>
          <Section title="ייצוא וייבוא JSON" open={false}>
            <AoiGeometryTransfer
              image={image}
              set={set}
              dirty={dirty}
              canImport={canEdit && actor !== null && !editionArchived}
              openSet={openSet}
              onImported={(geometry) => {
                onStartNew(null, geometry);
              }}
            />
          </Section>
        </aside>
      </div>

      {pendingDelete !== null ? (
        <ConfirmDialog
          title={`מחיקת האזור ${pendingDelete}`}
          confirmLabel="מחיקת האזור"
          onCancel={() => {
            setPendingDelete(null);
          }}
          onConfirm={() => {
            handleAction({ type: 'delete', regionId: pendingDelete });
            setPendingDelete(null);
          }}
        >
          {`האזור (${AOI_CATEGORY_LABELS[state.present.regions.find((region) => region.id === pendingDelete)?.category ?? 'print']}) יוסר מהטיוטה, יחד עם הכרעות החפיפה שלו. אפשר לבטל זאת (Ctrl+Z) עד לשמירה; גרסאות שכבר נשמרו אינן נמחקות.`}
        </ConfirmDialog>
      ) : null}
      {confirm === 'approve' && set !== null ? (
        <ConfirmDialog title={`אישור גרסה ${formatNumber(set.versionNumber)}`} confirmLabel="אישור הגרסה" onConfirm={approve} onCancel={() => { setConfirm(null); }}>
          {approvedSet && approvedSet.id !== set.id
            ? `גרסה ${formatNumber(approvedSet.versionNumber)}, המאושרת כעת, תסומן כמוחלפת ותישמר כפי שהיא, עם הגיבוב שלה. סיווגים שכבר נעשו לפיה אינם משתנים. לאחר האישור הגרסה החדשה אינה ניתנת לשינוי.`
            : 'לאחר האישור הגרסה אינה ניתנת לשינוי. שינוי עתידי ייעשה בגרסה חדשה, והגרסה הזו תישמר כפי שהיא.'}
        </ConfirmDialog>
      ) : null}
      {confirm === 'archive' && set !== null ? (
        <ConfirmDialog title={`העברת גרסה ${formatNumber(set.versionNumber)} לארכיון`} confirmLabel="העברה לארכיון" onConfirm={archive} onCancel={() => { setConfirm(null); }}>
          הגרסה לא תוצע עוד לעריכה או לאישור. היא אינה נמחקת, ואפשר לפתוח גרסה חדשה במקומה.
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
