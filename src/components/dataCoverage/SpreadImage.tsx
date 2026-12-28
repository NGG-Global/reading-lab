import { useMemo, useState } from 'react';
import { useReferenceImageStore, useStoredReferenceImages } from '../../hooks/useReferenceImageStore';
import type { AoiCategory, AoiSet, ReferenceImage } from '../../models';
import { AOI_CATEGORY_LABELS } from '../../utils/labels';
import { FixationCanvas } from '../analysis/FixationCanvas';
import { ReferenceImageView } from '../stimuli/ReferenceImageView';
import { CheckboxField } from '../ui/CheckboxField';

const LAYERS: readonly { key: string; label: string; categories: readonly AoiCategory[] }[] = [
  { key: 'print', label: AOI_CATEGORY_LABELS.print, categories: ['print'] },
  { key: 'illustration', label: AOI_CATEGORY_LABELS.illustration, categories: ['illustration'] },
  { key: 'other', label: 'אזורים אחרים', categories: ['other_print', 'other_page', 'ignore'] },
];

/** תמונת הכפולה מהמאגר, עם אזורי העניין המאושרים. מוצגת לקריאה, עם הגדלה והזזה. */
export function SpreadImage({ image, aoi, label }: { image: ReferenceImage; aoi: AoiSet | null; label: string }) {
  const images = useMemo(() => [image], [image]);
  useStoredReferenceImages(images);
  const stored = useReferenceImageStore().get(image.sha256);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set(['other']));
  const regions = useMemo(() => {
    const visible = new Set(LAYERS.filter((layer) => !hidden.has(layer.key)).flatMap((layer) => layer.categories));
    return (aoi?.regions ?? []).filter((region) => visible.has(region.category));
  }, [aoi, hidden]);
  if (stored === undefined || stored === null) return <ReferenceImageView image={image} label={label} showLoadHint className="max-h-80" />;
  return (
    <div className="space-y-2">
      <FixationCanvas
        widthPx={image.widthPx}
        heightPx={image.heightPx}
        dataUrl={stored.dataUrl}
        label={label}
        regions={regions}
        points={[]}
        showPath={false}
        selectedKey={null}
        onSelect={() => undefined}
      />
      {aoi === null ? (
        <p className="text-sm text-ink-2">אין לתמונה גרסת AOI מאושרת ותקינה, ולכן לא מוצגים אזורים.</p>
      ) : (
        <div role="group" aria-label="אזורי העניין המוצגים" className="flex flex-wrap gap-x-5">
          {LAYERS.map((layer) => (
            <CheckboxField
              key={layer.key}
              checked={!hidden.has(layer.key)}
              onChange={(on) => {
                setHidden((current) => {
                  const next = new Set(current);
                  if (on) next.delete(layer.key);
                  else next.add(layer.key);
                  return next;
                });
              }}
            >
              {layer.label}
            </CheckboxField>
          ))}
        </div>
      )}
    </div>
  );
}
