import { useCallback } from 'react';
import type { ReferenceImage } from '../models';
import { stimulusImageRequest, storedFileOfImage } from '../services/researchFiles';
import { useResearchFiles } from './useResearchFiles';

export interface StimulusImageToStore {
  image: ReferenceImage;
  bytes: Uint8Array;
  /** תיאור למסך בלבד. */
  label: string;
}

/** שומר תמונות ייחוס במאגר הפרטי של המחקר, עבור רשומות שכבר נשמרו בספריית הספרים. */
export function useStoreStimulusImages() {
  const { upload, canStore, snapshot, storage } = useResearchFiles();
  const store = useCallback(
    (images: readonly StimulusImageToStore[], source: 'stimulus_set' | 'single_image') => {
      const seen = new Set<string>();
      const items = images
        .filter(({ image }) => {
          if (seen.has(image.sha256)) return false;
          seen.add(image.sha256);
          return true;
        })
        .map(({ image, bytes, label }) => ({
          label,
          byteSize: bytes.byteLength,
          request: stimulusImageRequest(image, bytes, source),
        }));
      return upload(items);
    },
    [upload],
  );
  return {
    store,
    canStore: canStore('stimuli'),
    /** המרשם נקרא, ומצב השמירה ידוע. */
    isKnown: snapshot !== null,
    isMemory: storage === 'memory',
    isStored: (image: Pick<ReferenceImage, 'sha256'>) =>
      snapshot !== null && storedFileOfImage(snapshot.files, image) !== null,
  };
}
