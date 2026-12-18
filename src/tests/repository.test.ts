import { describe, expect, it, vi } from 'vitest';
import { InMemoryStudyRepository } from '../repositories';
import { generateDemoDataset } from '../services/demoData';

const dataset = generateDemoDataset({ referenceDate: '2026-12-18' });

describe('InMemoryStudyRepository', () => {
  it('starts empty', async () => {
    const repository = new InMemoryStudyRepository();
    await expect(repository.getDataset()).resolves.toBeNull();
    await expect(repository.listParticipants()).resolves.toEqual([]);
    await expect(repository.listSessions()).resolves.toEqual([]);
    await expect(repository.listRecordings()).resolves.toEqual([]);
    await expect(repository.listQuestionnaires()).resolves.toEqual([]);
    await expect(repository.listTasks()).resolves.toEqual([]);
  });

  it('returns the stored records after a dataset is loaded', async () => {
    const repository = new InMemoryStudyRepository();
    await repository.replaceDataset(dataset);
    await expect(repository.getDataset()).resolves.toEqual(dataset);
    await expect(repository.listParticipants()).resolves.toEqual(dataset.participants);
    await expect(repository.listSessions()).resolves.toEqual(dataset.sessions);
    await expect(repository.listRecordings()).resolves.toEqual(dataset.recordings);
    await expect(repository.listQuestionnaires()).resolves.toEqual(dataset.questionnaires);
    await expect(repository.listTasks()).resolves.toEqual(dataset.tasks);
  });

  it('returns copies, so callers cannot mutate the stored data', async () => {
    const repository = new InMemoryStudyRepository(dataset);
    const participants = await repository.listParticipants();
    participants.pop();
    const snapshot = await repository.getDataset();
    snapshot?.sessions.splice(0);

    await expect(repository.listParticipants()).resolves.toHaveLength(dataset.participants.length);
    await expect(repository.listSessions()).resolves.toHaveLength(dataset.sessions.length);
  });

  it('does not keep a reference to the dataset it was given', async () => {
    const input = structuredClone(dataset);
    const repository = new InMemoryStudyRepository();
    await repository.replaceDataset(input);
    input.participants.length = 0;
    await expect(repository.listParticipants()).resolves.toHaveLength(dataset.participants.length);
  });

  it('clears all data', async () => {
    const repository = new InMemoryStudyRepository(dataset);
    await repository.clear();
    await expect(repository.getDataset()).resolves.toBeNull();
  });

  it('notifies subscribers on every change until they unsubscribe', async () => {
    const repository = new InMemoryStudyRepository();
    const listener = vi.fn();
    const unsubscribe = repository.subscribe(listener);

    await repository.replaceDataset(dataset);
    await repository.clear();
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    await repository.replaceDataset(dataset);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('never writes to browser storage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const repository = new InMemoryStudyRepository();
    await repository.replaceDataset(dataset);
    await repository.clear();
    expect(setItem).not.toHaveBeenCalled();
  });
});
