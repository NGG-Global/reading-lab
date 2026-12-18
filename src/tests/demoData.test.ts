import { describe, expect, it } from 'vitest';
import { InMemoryStudyRepository } from '../repositories';
import { DEMO_DYAD_COUNT, generateDemoDataset, loadDemoData } from '../services/demoData';
import { isIsoDate } from '../utils/dates';

const REFERENCE_DATE = '2026-12-18';
const dataset = generateDemoDataset({ referenceDate: REFERENCE_DATE });

describe('generateDemoDataset', () => {
  it('is deterministic for the same reference date and seed', () => {
    expect(generateDemoDataset({ referenceDate: REFERENCE_DATE })).toEqual(dataset);
  });

  it('produces different data for a different seed', () => {
    expect(generateDemoDataset({ referenceDate: REFERENCE_DATE, seed: 7 })).not.toEqual(dataset);
  });

  it('is marked as synthetic and anchored to the reference date', () => {
    expect(dataset.origin).toBe('synthetic');
    expect(dataset.asOf).toBe(REFERENCE_DATE);
  });

  it('creates one child and one caregiver per dyad', () => {
    expect(dataset.participants).toHaveLength(DEMO_DYAD_COUNT * 2);
    const dyadIds = new Set(dataset.participants.map((participant) => participant.dyadId));
    expect(dyadIds.size).toBe(DEMO_DYAD_COUNT);
    for (const dyadId of dyadIds) {
      const roles = dataset.participants
        .filter((participant) => participant.dyadId === dyadId)
        .map((participant) => participant.role)
        .sort();
      expect(roles).toEqual(['caregiver', 'child']);
    }
  });

  it('uses unique study codes in the expected format', () => {
    const allIds = [
      ...dataset.participants,
      ...dataset.sessions,
      ...dataset.recordings,
      ...dataset.questionnaires,
      ...dataset.tasks,
    ].map((record) => record.id);
    expect(new Set(allIds).size).toBe(allIds.length);
    for (const id of allIds) {
      expect(id).toMatch(/^RL-[CPSRQT]-\d{3,4}$/);
    }
  });

  it('contains no identifying fields – only study codes and research attributes', () => {
    const allowedKeys = ['ageMonths', 'dyadId', 'id', 'registeredOn', 'role', 'status'];
    for (const participant of dataset.participants) {
      expect(Object.keys(participant).sort()).toEqual(allowedKeys);
    }
  });

  it('assigns an age only to children', () => {
    for (const participant of dataset.participants) {
      if (participant.role === 'child') {
        expect(participant.ageMonths).toBeGreaterThanOrEqual(30);
        expect(participant.ageMonths).toBeLessThanOrEqual(37);
      } else {
        expect(participant.ageMonths).toBeNull();
      }
    }
  });

  it('keeps referential integrity between records', () => {
    const dyadIds = new Set(dataset.participants.map((participant) => participant.dyadId));
    const childIds = new Set(
      dataset.participants.filter((p) => p.role === 'child').map((p) => p.id),
    );
    const sessionsById = new Map(dataset.sessions.map((session) => [session.id, session]));

    for (const session of dataset.sessions) {
      expect(dyadIds.has(session.dyadId)).toBe(true);
    }
    for (const recording of dataset.recordings) {
      expect(sessionsById.get(recording.sessionId)?.status).toBe('completed');
    }
    for (const questionnaire of dataset.questionnaires) {
      expect(childIds.has(questionnaire.childId)).toBe(true);
    }
    expect(dataset.questionnaires).toHaveLength(DEMO_DYAD_COUNT);
  });

  it('has exactly one recording per completed session', () => {
    const completed = dataset.sessions.filter((session) => session.status === 'completed');
    expect(dataset.recordings).toHaveLength(completed.length);
    expect(new Set(dataset.recordings.map((recording) => recording.sessionId)).size).toBe(
      completed.length,
    );
  });

  it('keeps dates chronologically consistent', () => {
    for (const session of dataset.sessions) {
      expect(isIsoDate(session.scheduledOn)).toBe(true);
      if (session.status === 'scheduled') {
        expect(session.scheduledOn > REFERENCE_DATE).toBe(true);
      } else {
        expect(session.scheduledOn <= REFERENCE_DATE).toBe(true);
      }
    }
    for (const participant of dataset.participants) {
      expect(participant.registeredOn < REFERENCE_DATE).toBe(true);
    }
    for (const questionnaire of dataset.questionnaires) {
      if (questionnaire.status === 'completed') {
        expect(questionnaire.completedOn).not.toBeNull();
        expect((questionnaire.completedOn ?? '') <= REFERENCE_DATE).toBe(true);
      } else {
        expect(questionnaire.completedOn).toBeNull();
      }
    }
  });

  it('maps only recordings that passed quality review', () => {
    for (const recording of dataset.recordings) {
      if (recording.qualityReview !== 'approved') {
        expect(recording.mapping).toBe('not_started');
      }
    }
  });
});

describe('loadDemoData', () => {
  it('replaces the repository contents with a synthetic dataset', async () => {
    const repository = new InMemoryStudyRepository();
    await loadDemoData(repository, { referenceDate: REFERENCE_DATE });
    await expect(repository.getDataset()).resolves.toEqual(dataset);
  });
});
