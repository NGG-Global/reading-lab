import { describe, expect, it, vi } from 'vitest';
import { InMemoryStudyRepository } from '../repositories';
import { generateDemoDataset } from '../services/demoData';

const dataset = generateDemoDataset({ referenceDate: '2026-12-18' });

describe('InMemoryStudyRepository', () => {
  it('starts empty', async () => {
    const repository = new InMemoryStudyRepository();
    await expect(repository.getDataset()).resolves.toBeNull();
    await expect(repository.listStories()).resolves.toEqual([]);
    await expect(repository.listParticipants()).resolves.toEqual([]);
    await expect(repository.listConditions()).resolves.toEqual([]);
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
    await expect(repository.listStories()).resolves.toEqual(dataset.stories);
    await expect(repository.listSessions()).resolves.toEqual(dataset.sessions);
    await expect(repository.listConditions()).resolves.toEqual(dataset.conditions);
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

  it('stores observed data as given, including deviations and invalid records', async () => {
    const observed = structuredClone(dataset);
    const [firstCondition] = observed.conditions;
    const [firstParticipant] = observed.participants;
    if (!firstCondition || !firstParticipant) throw new Error('fixture');
    firstCondition.presentationOrder = 3;
    observed.participants.push(structuredClone(firstParticipant));

    const repository = new InMemoryStudyRepository();
    await repository.replaceDataset(observed);

    await expect(repository.getDataset()).resolves.toEqual(observed);
  });

  it('preserves null and zero values as distinct', async () => {
    const stored = structuredClone(dataset);
    const [first, second] = stored.questionnaires;
    if (!first || !second) throw new Error('fixture');
    first.vocabularyScore = 0;
    second.vocabularyScore = null;

    const repository = new InMemoryStudyRepository(stored);
    const [readFirst, readSecond] = await repository.listQuestionnaires();
    expect(readFirst?.vocabularyScore).toBe(0);
    expect(readSecond?.vocabularyScore).toBeNull();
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
