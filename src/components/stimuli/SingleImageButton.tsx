import { ImageUp } from 'lucide-react';
import { useId, useState, type ChangeEvent } from 'react';
import { readSingleReferenceImage, type ImageSetReadResult } from '../../services/stimulusImport';
import type { EditionSlot } from '../../services/stimulusLibrary';
import { browserDecodesPng } from '../../utils/files';

interface SingleImageButtonProps {
  slot: EditionSlot;
  label: string;
  onLoaded: (result: ImageSetReadResult) => void;
}

/** בחירה של תמונת PNG אחת למקום אחד ברצף. התמונה נבדקת ומושווית לגרסאות של המקום בלבד. */
export function SingleImageButton({ slot, label, onLoaded }: SingleImageButtonProps) {
  const inputId = useId();
  const [busy, setBusy] = useState(false);

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    void readSingleReferenceImage(
      { name: file.name, size: file.size, read: async () => new Uint8Array(await file.arrayBuffer()) },
      { sequence: slot.sequence, kind: slot.kind, pageLabel: slot.current.pageLabel },
      { decode: browserDecodesPng },
    ).then((result) => {
      setBusy(false);
      onLoaded(result);
    });
  };

  return (
    <label
      htmlFor={inputId}
      className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 text-sm font-medium text-ink hover:bg-surface-hover has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent has-disabled:cursor-not-allowed has-disabled:opacity-60"
    >
      <ImageUp size={15} aria-hidden="true" />
      {busy ? 'קורא…' : 'בחירת תמונה אחת'}
      <span className="sr-only">{`: ${label}`}</span>
      <input
        id={inputId}
        type="file"
        accept=".png,image/png"
        disabled={busy}
        className="sr-only"
        onChange={handleChange}
      />
    </label>
  );
}
