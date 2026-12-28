import { buildDemoTimeseries } from '../services/demoRawExport';
import { buildZip, type ZipFixtureEntry } from './zipFixture';

/** ייצוא סינתטי של הקלטה אחת, במבנה המתועד: וידאו (רק כותרת `ftyp`), מזהה וקובצי מבט. */
export const VIEW_REF = '00000000-0000-4000-8000-0000000000a1';
export const VIDEO_NAME = '0a1b2c3d_0.0-0.3.mp4';
export const FAKE_MP4 = Uint8Array.from([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 1, 2, 3, 4, 5, 6, 7, 8]);

export function infoJson(ref: string, durationNs = 300_000_000): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ recording_id: ref, duration: durationNs, wearer_name: 'IGNORED' }));
}

export async function viewEntries(ref = VIEW_REF): Promise<ZipFixtureEntry[]> {
  const files = await Promise.all(
    buildDemoTimeseries(ref, 0).map(async (entry) => {
      const read = await entry.read();
      if (!read.ok) throw new Error('fixture');
      return { name: `rec/${entry.path.split('/').at(-1) ?? ''}`, data: read.data };
    }),
  );
  return [{ name: 'rec/info.json', data: infoJson(ref) }, ...files, { name: `rec/${VIDEO_NAME}`, data: FAKE_MP4 }];
}

export async function viewArchive(change: (entries: ZipFixtureEntry[]) => ZipFixtureEntry[] = (entries) => entries): Promise<Uint8Array> {
  return buildZip(change(await viewEntries())).bytes;
}
