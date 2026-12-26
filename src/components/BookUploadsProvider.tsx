import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BookUploadsContext,
  type BookUploadFailure,
  type BookUploadJob,
  type BookUploadPlan,
  type BookUploadsValue,
} from '../hooks/bookUploadsContext';
import { useReportUnsaved } from '../hooks/useReportUnsaved';
import { useResearchFiles } from '../hooks/useResearchFiles';
import { useStudyData } from '../hooks/useStudyData';
import type { DatasetChanges, ReferenceImage, StudyDataset, WriteFailureReason } from '../models';
import { findEditionByIdentity } from '../services/bookLibrary';
import { bookContentSha256, openBookPackage } from '../services/bookPackageReader';
import type { LoadedReferenceImage } from '../services/stimulusImport';
import { buildNewEditionChanges, buildNewRevisionChanges, planReselection } from '../services/stimulusLibrary';
import { browserDecodesJpeg, browserDecodesPng } from '../utils/files';

type Registered =
  | { ok: true; editionId: string; images: { image: ReferenceImage; bytes: Uint8Array }[] }
  | { ok: false; failure: BookUploadFailure };

const SAVE_ATTEMPTS = 20;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * תור ההעלאה של ספרים לענן (שלב 19A). ספר אחד נקרא, נבדק ומועלה בכל רגע, כדי שהזיכרון
 * יוגבל לחבילה אחת. הרכיב יושב מתחת ל-`ResearchApp`: יציאה, סיום ההתחברות או החלפת מחקר
 * עוצרים את ההעלאה. מה שכבר נשמר נשאר, ובחירה חוזרת של אותו קובץ ממשיכה משם.
 */
export function BookUploadsProvider({ children }: { children: ReactNode }) {
  const { dataset, applyChanges, refresh: refreshStudy } = useStudyData();
  const { storeBook } = useResearchFiles();
  const [jobs, setJobs] = useState<readonly BookUploadJob[]>([]);
  const datasetRef = useRef<StudyDataset | null>(dataset);
  const plans = useRef(new Map<string, { plan: BookUploadPlan; controller: AbortController }>());
  const queue = useRef<Promise<void>>(Promise.resolve());
  const counter = useRef(0);

  useEffect(() => {
    datasetRef.current = dataset;
  }, [dataset]);
  useEffect(() => {
    const open = plans.current;
    return () => {
      for (const entry of open.values()) entry.controller.abort();
    };
  }, []);

  const patch = useCallback((id: string, next: Partial<BookUploadJob>) => {
    setJobs((current) => current.map((job) => (job.id === id ? { ...job, ...next } : job)));
  }, []);

  /** שומר בספרייה, וממתין אם שמירה אחרת מתבצעת כעת. */
  const saveToLibrary = useCallback(
    async (changes: DatasetChanges, description: string) => {
      for (let attempt = 1; ; attempt += 1) {
        const outcome = await applyChanges(changes, description);
        if (outcome.ok || outcome.reason !== 'busy' || attempt === SAVE_ATTEMPTS) return outcome;
        await pause(250);
      }
    },
    [applyChanges],
  );

  /** קורא מחדש את הספרייה, וממתין שהתוצאה תגיע לרכיב. */
  const reloadLibrary = useCallback(async () => {
    await refreshStudy();
    await pause(0);
  }, [refreshStudy]);

  /** התמונות של מהדורה קיימת לפי הגיבוב, עם גרסאות חדשות רק כשאושרו. */
  const registerInEdition = useCallback(
    async (editionId: string, loaded: readonly LoadedReferenceImage[], allowRevisions: boolean): Promise<Registered> => {
      const current = datasetRef.current;
      if (current === null) return { ok: false, failure: { kind: 'edition_differs' } };
      const plan = planReselection(current, editionId, loaded);
      if (!plan.ok) return { ok: false, failure: { kind: 'edition_differs' } };
      const changed = plan.matches.filter((match) => match.status === 'changed');
      const created = new Map<number, ReferenceImage>();
      if (changed.length > 0) {
        if (!allowRevisions) return { ok: false, failure: { kind: 'edition_differs' } };
        const code = current.stimulusEditions.find((edition) => edition.id === editionId)?.editionCode ?? '';
        const changes = buildNewRevisionChanges(current, editionId, plan.matches);
        const outcome = await saveToLibrary(changes, `נשמרו גרסאות חדשות לתמונות במהדורה ${code}`);
        if (!outcome.ok) return { ok: false, failure: { kind: 'library', reason: outcome.reason } };
        for (const image of changes.referenceImages ?? []) {
          created.set(image.sequence, { ...image, id: outcome.createdIds[image.id] ?? image.id });
        }
      }
      return {
        ok: true,
        editionId,
        images: plan.matches.flatMap((match) => {
          const image = match.status === 'changed' ? created.get(match.slot.sequence) : match.revision;
          return image === undefined ? [] : [{ image, bytes: match.image.bytes }];
        }),
      };
    },
    [saveToLibrary],
  );

  const register = useCallback(
    async (plan: BookUploadPlan, loaded: readonly LoadedReferenceImage[]): Promise<Registered> => {
      const { target } = plan;
      if (target.kind === 'existing') return registerInEdition(target.editionId, loaded, target.allowRevisions);
      const join = () => {
        const current = datasetRef.current;
        return current === null ? null : findEditionByIdentity(current, target.draft);
      };
      // ניסיון חוזר, או ספר שחוקר/ת אחר/ת הוסיף/ה בינתיים: מצטרפים למהדורה הקיימת.
      const known = join();
      if (known !== null) return registerInEdition(known.id, loaded, false);
      const current = datasetRef.current;
      if (current === null) return { ok: false, failure: { kind: 'edition_differs' } };
      const changes = buildNewEditionChanges(current, target.draft, loaded);
      const outcome = await saveToLibrary(changes, `נוספה מהדורה ${target.draft.editionCode.trim()} לספריית הגירויים`);
      if (!outcome.ok) {
        await reloadLibrary();
        const joined = join();
        return joined === null
          ? { ok: false, failure: { kind: 'library', reason: outcome.reason satisfies WriteFailureReason } }
          : registerInEdition(joined.id, loaded, false);
      }
      const editionId = changes.stimulusEditions?.[0]?.id ?? '';
      return {
        ok: true,
        editionId: outcome.createdIds[editionId] ?? editionId,
        images: (changes.referenceImages ?? []).map((image, index) => ({
          image: {
            ...image,
            id: outcome.createdIds[image.id] ?? image.id,
            editionId: outcome.createdIds[editionId] ?? editionId,
          },
          bytes: loaded[index]?.bytes ?? new Uint8Array(),
        })),
      };
    },
    [registerInEdition, reloadLibrary, saveToLibrary],
  );

  const run = useCallback(
    async (id: string) => {
      const entry = plans.current.get(id);
      if (entry === undefined) return;
      const { plan, controller } = entry;
      const { signal } = controller;
      const stop = (failure: BookUploadFailure) => {
        const cancelled = signal.aborted || (failure.kind === 'files' && failure.reason === 'cancelled');
        patch(id, { status: cancelled ? 'cancelled' : 'failed', failure: cancelled ? null : failure });
      };
      if (signal.aborted) {
        stop({ kind: 'package_changed' });
        return;
      }
      patch(id, { status: 'checking', failure: null, progress: null });
      const opened = await openBookPackage(plan.input, { decode: browserDecodesPng, decodePreview: browserDecodesJpeg });
      const unread = opened.issues.some((issue) => issue.detail === 'read_failed');
      if (unread) {
        stop({ kind: 'files', reason: 'read_failed' });
        return;
      }
      if (opened.issues.length > 0 || (await bookContentSha256(opened.images)) !== plan.review.contentSha256 || signal.aborted) {
        stop({ kind: 'package_changed' });
        return;
      }
      patch(id, { status: 'registering' });
      const registered = await register(plan, opened.images);
      if (!registered.ok) {
        stop(registered.failure);
        return;
      }
      patch(id, { status: 'uploading', editionId: registered.editionId });
      // נשמרים רק ארכיונים נקיים, כפי שנמצאו בקריאה הזו.
      const clean = opened.archives.length > 0 && opened.archives.every((archive) => archive.impurities.length === 0);
      const outcome = await storeBook(
        {
          editionId: registered.editionId,
          source: plan.review.source,
          contentSha256: plan.review.contentSha256,
          images: registered.images,
          archives: plan.storeOriginal && clean ? opened.archives.map((archive) => archive.bytes) : [],
        },
        {
          signal,
          onProgress: (progress) => {
            patch(id, { progress });
          },
        },
      );
      if (!outcome.ok) {
        stop({ kind: 'files', reason: outcome.reason });
        return;
      }
      plans.current.delete(id);
      patch(id, { status: 'done', result: outcome });
    },
    [patch, register, storeBook],
  );

  // התור נשאר פעיל גם כשהפונקציות מתחלפות בין רינדורים.
  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  }, [run]);
  const enqueue = useCallback(
    (id: string) => {
      queue.current = queue.current
        .then(() => runRef.current(id))
        .catch(() => {
          patch(id, { status: 'failed', failure: { kind: 'files', reason: 'failed' } });
        });
    },
    [patch],
  );

  const start = useCallback(
    (incoming: readonly BookUploadPlan[]) => {
      const created = incoming.map((plan): BookUploadJob => {
        counter.current += 1;
        const id = `book-${String(counter.current)}`;
        plans.current.set(id, { plan, controller: new AbortController() });
        return {
          id,
          title: plan.title,
          editionId: plan.target.kind === 'existing' ? plan.target.editionId : null,
          status: 'waiting',
          progress: null,
          failure: null,
          result: null,
        };
      });
      // העלאה חדשה של אותה מהדורה מחליפה ברשימה ניסיון קודם שלא הושלם.
      const replaced = new Set(created.flatMap((job) => (job.editionId === null ? [] : [job.editionId])));
      setJobs((current) => [
        ...current.filter(
          (job) => !((job.status === 'failed' || job.status === 'cancelled') && job.editionId !== null && replaced.has(job.editionId)),
        ),
        ...created,
      ]);
      for (const job of created) enqueue(job.id);
    },
    [enqueue],
  );

  const cancel = useCallback((jobId: string) => {
    plans.current.get(jobId)?.controller.abort();
    setJobs((current) =>
      current.map((job) => (job.id === jobId && job.status === 'waiting' ? { ...job, status: 'cancelled' } : job)),
    );
  }, []);

  const retry = useCallback(
    (jobId: string) => {
      const entry = plans.current.get(jobId);
      if (entry === undefined) return;
      entry.controller = new AbortController();
      patch(jobId, { status: 'waiting', failure: null, progress: null });
      enqueue(jobId);
    },
    [enqueue, patch],
  );

  const clearFinished = useCallback(() => {
    setJobs((current) => {
      const open = current.filter((job) => isOpen(job));
      const ids = new Set(open.map((job) => job.id));
      for (const id of [...plans.current.keys()]) if (!ids.has(id)) plans.current.delete(id);
      return open;
    });
  }, []);

  const isActive = jobs.some(isOpen);
  useReportUnsaved(isActive);

  const value = useMemo<BookUploadsValue>(
    () => ({
      jobs,
      isActive,
      start,
      cancel,
      retry,
      clearFinished,
      stateOfEdition: (editionId) => {
        const last = jobs.filter((job) => job.editionId === editionId).at(-1);
        if (last === undefined) return null;
        return isOpen(last) ? 'active' : last.status === 'failed' ? 'failed' : null;
      },
    }),
    [jobs, isActive, start, cancel, retry, clearFinished],
  );
  return <BookUploadsContext value={value}>{children}</BookUploadsContext>;
}

function isOpen(job: BookUploadJob): boolean {
  return job.status !== 'done' && job.status !== 'failed' && job.status !== 'cancelled';
}
