import { Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { ReferenceImage, ResearchFileFailure, StudyDataset } from '../../models';
import { toResearchFileFailure } from '../../repositories';
import { buildBookArchive } from '../../services/bookArchive';
import type { BookSummary } from '../../services/bookLibrary';
import { hasStoredOriginal } from '../../services/bookPackageStore';
import { storedFileOfImage } from '../../services/researchFiles';
import { downloadFile } from '../../utils/download';
import { formatFileSize } from '../../utils/format';
import { FileFailure } from '../files/FileFailure';
import { Button } from '../ui/Button';
import { Meter } from '../ui/Meter';
import { Modal } from '../ui/Modal';
import { editionTitle } from './stimulusText';

/**
 * הורדת ספר למכשיר: הקובץ המקורי, אם נשמר, או ZIP שנבנה מתמונות ה-PNG השמורות. כל תמונה
 * וכל חלק נבדקים מול הגיבוב הרשום; אם משהו אינו תואם, לא יורד קובץ.
 */
export function BookDownloadDialog({ dataset, book, onClose }: { dataset: StudyDataset; book: BookSummary; onClose: () => void }) {
  const { snapshot, download, downloadOriginals } = useResearchFiles();
  const [percent, setPercent] = useState<number | null>(null);
  const [failure, setFailure] = useState<ResearchFileFailure | null>(null);
  const [done, setDone] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const { edition, slots, currentPackage } = book;
  const originalBytes = currentPackage?.parts.reduce((sum, part) => sum + part.byteSize, 0) ?? 0;
  const imageBytes = slots.reduce((sum, slot) => sum + slot.current.byteSize, 0);
  const busy = percent !== null;

  const run = (action: (signal: AbortSignal) => Promise<{ filename: string; content: Uint8Array<ArrayBuffer> }[]>) => {
    const current = new AbortController();
    controller.current = current;
    setFailure(null);
    setDone(false);
    setPercent(0);
    void action(current.signal)
      .then((files) => {
        if (current.signal.aborted) return;
        for (const file of files) downloadFile({ ...file, mimeType: 'application/zip' });
        setDone(true);
      })
      .catch((error: unknown) => {
        if (!current.signal.aborted) setFailure(toResearchFileFailure(error));
      })
      .finally(() => {
        if (controller.current === current) setPercent(null);
      });
  };

  const downloadOriginal = () => {
    if (!hasStoredOriginal(currentPackage)) return;
    run(async (signal) => {
      const archives = await downloadOriginals(currentPackage, {
        signal,
        onProgress: (received, total) => {
          setPercent((received / total) * 100);
        },
      });
      return archives.map((content, index) => ({
        filename: `${edition.editionCode}-original${archives.length === 1 ? '' : `-${String(index + 1)}`}.zip`,
        content,
      }));
    });
  };

  const downloadRebuilt = () => {
    if (snapshot === null) return;
    run(async (signal) => {
      const images: { image: ReferenceImage; bytes: Uint8Array }[] = [];
      let received = 0;
      for (const { current: image } of slots) {
        const file = storedFileOfImage(snapshot.files, image);
        if (file === null) throw new Error('stored copy expected');
        images.push({ image, bytes: await download(file, signal) });
        received += image.byteSize;
        setPercent((received / imageBytes) * 100);
      }
      return [{ filename: `${edition.editionCode}.zip`, content: buildBookArchive(images) }];
    });
  };

  return (
    <Modal title="הורדת הספר כ-ZIP" description={editionTitle(edition, dataset.stories)} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p className="leading-relaxed text-ink-2">הקובץ נשמר במכשיר שלך. יש לשמור אותו רק במקום שאושר לחומרי המחקר.</p>
        <section className="space-y-2 rounded-md border border-line p-3">
          <h3 className="font-medium text-ink">הקובץ המקורי</h3>
          {hasStoredOriginal(currentPackage) ? (
            <>
              <p className="text-ink-2">{`זהה בדיוק לקובץ שהועלה${currentPackage.archiveCount > 1 ? `, ב-${String(currentPackage.archiveCount)} קבצים` : ''} · ${formatFileSize(originalBytes)}`}</p>
              <Button icon={<Download size={16} aria-hidden="true" />} disabled={busy} onClick={downloadOriginal}>
                הורדת הקובץ המקורי
              </Button>
            </>
          ) : (
            <p className="text-ink-2">קובץ מקורי אינו שמור במלואו לגרסה זו.</p>
          )}
        </section>
        <section className="space-y-2 rounded-md border border-line p-3">
          <h3 className="font-medium text-ink">ZIP מהתמונות השמורות</h3>
          <p className="text-ink-2">
            {`כל קובצי ה-PNG ללא שינוי, עם אינדקס חדש ושמות קבצים אחידים · כ-${formatFileSize(imageBytes)}`}
          </p>
          <Button icon={<Download size={16} aria-hidden="true" />} disabled={busy || book.missingImages.length > 0} onClick={downloadRebuilt}>
            הורדת ZIP מהתמונות
          </Button>
          {book.missingImages.length > 0 ? <p className="text-ink-2">יתאפשר אחרי שכל התמונות יישמרו בענן.</p> : null}
        </section>
        {percent === null ? null : (
          <div className="space-y-2">
            <Meter percent={percent} label="התקדמות ההורדה" />
            <Button
              size="sm"
              onClick={() => {
                controller.current?.abort();
                controller.current = null;
                setPercent(null);
              }}
            >
              ביטול ההורדה
            </Button>
          </div>
        )}
        <FileFailure failure={failure} />
        {done ? (
          <p role="status" className="text-success-ink">
            הקובץ נבדק והורד.
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
