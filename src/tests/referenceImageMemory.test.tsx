import { act, render, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { describe, expect, it } from 'vitest';
import { ReferenceImageStoreProvider } from '../components/ReferenceImageStoreProvider';
import type { ReferenceImageStoreValue } from '../hooks/referenceImageStoreContext';
import { ResearchFilesContext, type ResearchFilesValue } from '../hooks/researchFilesContext';
import { useReferenceImageStore } from '../hooks/useReferenceImageStore';
import type { ResearchFile } from '../models';
import { sha256HexSync } from '../utils/sha256';

/* הגבול על תמונות הייחוס שבזיכרון (שלב 19A). */

const bytesOf = (value: number) => new Uint8Array(100).fill(value);
const shaOf = (value: number) => sha256HexSync(bytesOf(value));

function renderStore(storedValues: readonly number[]) {
  const downloaded: string[] = [];
  const files = storedValues.map((value): Partial<ResearchFile> => ({
    id: `F-${String(value)}`,
    kind: 'stimulus_image',
    sha256: shaOf(value),
    uploadStatus: 'stored',
    validation: 'valid',
    archivedAt: null,
  }));
  const value = {
    status: 'ready',
    snapshot: { files },
    download: (file: ResearchFile) => {
      downloaded.push(file.id);
      return Promise.resolve(bytesOf(Number(file.id.slice(2))));
    },
  } as unknown as ResearchFilesValue;
  const store: { current: ReferenceImageStoreValue | null } = { current: null };
  function Probe() {
    const current = useReferenceImageStore();
    useEffect(() => {
      store.current = current;
    });
    return null;
  }
  render(
    <ResearchFilesContext value={value}>
      <ReferenceImageStoreProvider memoryLimitBytes={250}>
        <Probe />
      </ReferenceImageStoreProvider>
    </ResearchFilesContext>,
  );
  const get = () => {
    if (store.current === null) throw new Error('store expected');
    return store.current;
  };
  const has = (entry: number) => get().get(shaOf(entry)) !== null;
  const load = async (entry: number) => {
    act(() => {
      get().loadStored([{ sha256: shaOf(entry) }]);
    });
    await waitFor(() => {
      expect(downloaded).toContain(`F-${String(entry)}`);
    });
    await act(() => Promise.resolve());
  };
  return { get, has, load, downloaded };
}

describe('the bound on reference images in memory', () => {
  it('drops the least recently used stored image, and downloads it again when needed', async () => {
    const { has, load, downloaded } = renderStore([1, 2, 3]);
    await load(1);
    await load(2);
    expect([has(1), has(2)]).toEqual([true, true]);
    await load(3);
    expect([has(1), has(2), has(3)]).toEqual([false, true, true]);
    await load(1);
    expect(has(1)).toBe(true);
    expect(downloaded.filter((id) => id === 'F-1')).toHaveLength(2);
  });

  it('never drops an image on screen, or one that has no stored copy', async () => {
    const { get, has, load } = renderStore([2, 3]);
    act(() => {
      get().register([{ sha256: shaOf(1), bytes: bytesOf(1) }]);
    });
    let release: () => void = () => undefined;
    act(() => {
      release = get().hold([{ sha256: shaOf(2) }]);
    });
    await load(2);
    await load(3);
    expect([has(1), has(2)]).toEqual([true, true]);
    act(() => {
      release();
    });
    expect(has(1)).toBe(true);
    expect([has(1), has(2), has(3)].filter(Boolean)).toHaveLength(2);
  });
});
