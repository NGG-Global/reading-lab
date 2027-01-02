import type { CloudEnrichment, EnrichmentBatchItem, ResearchFileSnapshot, StudyDataset } from '../models';
import { InMemoryResearchFileGateway, ResearchFileMemory } from '../repositories';
import { runCollection, type CollectionEnd, type CollectorDeps } from '../services/enrichmentCollector';
import { storeReviewedExport } from '../services/exportStore';
import { FakeAcquisitionCloud } from './fakeAcquisitionCloud';

/** שעון מדומה: המתנה מקדמת אותו, ולכן בדיקה של המתנות אינה ממתינה באמת. */
export class TestClock {
  time = Date.parse('2026-12-28T08:00:00.000Z');
  readonly waits: number[] = [];
  readonly now = () => this.time;
  readonly iso = () => new Date(this.time).toISOString();
  readonly wait = (ms: number) => {
    this.waits.push(ms);
    this.time += ms;
    return Promise.resolve();
  };
}

export const enabledMemory = () => new ResearchFileMemory({ stimuli: true, enrichments: true, eye_tracking: true });

/** חבר/ת צוות אחד/ת בדפדפן משלו/ה, מול אותו "מסד" ואותו Pupil Cloud מדומה. */
export function collector(
  dataset: StudyDataset,
  options: { memory?: ResearchFileMemory; cloud?: FakeAcquisitionCloud; clock?: TestClock; member?: string } = {},
) {
  const memory = options.memory ?? enabledMemory();
  const cloud = options.cloud ?? new FakeAcquisitionCloud();
  const clock = options.clock ?? new TestClock();
  const gateway = new InMemoryResearchFileGateway(memory, () => ({ role: 'researcher', memberCode: options.member ?? 'RA-01' }), { now: clock.iso });
  const state: { dataset: StudyDataset; snapshot: ResearchFileSnapshot | null } = { dataset, snapshot: null };
  const refresh = async () => {
    state.snapshot = await gateway.load();
  };
  // כמו התור של הספק: שמירה אחת בכל פעם.
  let queue: Promise<unknown> = Promise.resolve();
  const holds: (number | null)[] = [];
  return {
    memory,
    cloud,
    clock,
    gateway,
    state,
    holds,
    refresh,
    item: (enrichmentId: string): EnrichmentBatchItem => {
      const found = memory.collection?.items.filter((entry) => entry.pupilEnrichmentId === enrichmentId).at(-1);
      if (found === undefined) throw new Error('item expected');
      return found;
    },
    create: async (enrichmentIds: readonly string[]) => {
      const id = await gateway.createBatch({ enrichmentIds, discoveredCount: cloud.enrichments.size });
      await refresh();
      return id;
    },
    run: async (batchId: string, overrides: Partial<CollectorDeps> = {}): Promise<CollectionEnd> => {
      await refresh();
      return runCollection(batchId, {
        dataset: () => state.dataset,
        snapshot: () => state.snapshot,
        refresh,
        updateItem: (item, patch) => gateway.updateBatchItem(item, patch),
        download: (id, archive) => cloud.downloadEnrichment(id, archive),
        store: (review, replaces, signal) => {
          const result = queue.then(() => storeReviewedExport({ gateway, current: () => state.snapshot, refresh }, review, replaces, signal));
          queue = result.catch(() => undefined);
          return result;
        },
        recordAcquisition: async (record) => {
          await gateway.recordAcquisition(record);
        },
        onProgress: () => undefined,
        onHold: (until) => holds.push(until),
        now: clock.now,
        wait: clock.wait,
        signal: new AbortController().signal,
        ...overrides,
      });
    },
  };
}

export function cloudEntry(enrichmentId: string, overrides: Partial<CloudEnrichment> = {}): CloudEnrichment {
  return {
    enrichmentId,
    name: null,
    reportedType: 'reference-image-mapper',
    reportedStatus: 'SUCCESS',
    reportedCreatedAt: null,
    reportedUpdatedAt: null,
    ...overrides,
  };
}
